import io
import json
import os
import threading
import uuid
from datetime import datetime, timezone

from bson import ObjectId
from PIL import Image, UnidentifiedImageError
from pymongo.errors import PyMongoError

from .config import BLOB_READ_WRITE_TOKEN, IS_VERCEL
from .database import (
    check_database,
    get_events_collection,
    get_family_members_collection,
    get_settings_collection,
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
LOCAL_UPLOAD_ROOT = "/tmp/home_alone_uploads" if IS_VERCEL else os.path.join(BASE_DIR, "uploads")
LOCAL_DB_DIR = os.path.join(LOCAL_UPLOAD_ROOT, "_db")

DEFAULT_SETTINGS = {
    "camera_name": "Main Entrance",
    "recognition_threshold": 0.52,
    "event_cooldown_seconds": 12,
    "browser_notifications": True,
    "audio_alerts": True,
    "auto_snapshot": True,
}

_blob_lock = threading.Lock()
_local_lock = threading.Lock()


def is_blob_enabled():
    return bool(BLOB_READ_WRITE_TOKEN)


def get_storage_mode():
    if check_database():
        return "mongodb"
    if is_blob_enabled():
        return "vercel_blob"
    return "local_json"


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def _serialize_doc(doc):
    item = dict(doc)
    if "_id" in item:
        item["_id"] = str(item["_id"])
    created_at = item.get("created_at")
    if isinstance(created_at, datetime):
        item["created_at"] = created_at.isoformat()
    updated_at = item.get("updated_at")
    if isinstance(updated_at, datetime):
        item["updated_at"] = updated_at.isoformat()
    return item


def validate_image_bytes(image_bytes):
    """Validate image bytes using Pillow and return normalized MIME type."""
    try:
        with Image.open(io.BytesIO(image_bytes)) as img:
            img.verify()
            fmt = (img.format or "").upper()
        mime_map = {
            "JPEG": "image/jpeg",
            "JPG": "image/jpeg",
            "PNG": "image/png",
            "WEBP": "image/webp",
        }
        return mime_map.get(fmt, "image/jpeg")
    except (UnidentifiedImageError, OSError, ValueError):
        return None


def _blob_sdk():
    from vercel.blob import sync as blob_sync
    return blob_sync


def save_image(folder, filename, data_bytes, content_type="image/jpeg"):
    """Save image bytes to Vercel Blob when configured, else local disk."""
    pathname = f"{folder}/{filename}"
    if is_blob_enabled():
        blob_sync = _blob_sdk()
        result = blob_sync.put_blob(
            pathname,
            data_bytes,
            access="public",
            content_type=content_type,
            add_random_suffix=False,
            allow_overwrite=True,
        )
        return result.url, result.url

    target_dir = os.path.join(LOCAL_UPLOAD_ROOT, folder)
    os.makedirs(target_dir, exist_ok=True)
    target_path = os.path.join(target_dir, filename)
    with open(target_path, "wb") as f:
        f.write(data_bytes)
    return filename, None


def delete_image(folder, stored_ref):
    if not stored_ref:
        return
    if stored_ref.startswith("http://") or stored_ref.startswith("https://"):
        if is_blob_enabled():
            try:
                _blob_sdk().delete_blob(stored_ref)
            except Exception as err:
                print("Blob delete warning:", err)
        return

    local_path = os.path.join(LOCAL_UPLOAD_ROOT, folder, stored_ref)
    if os.path.exists(local_path):
        try:
            os.remove(local_path)
        except OSError as err:
            print("Local file delete warning:", err)


def get_local_folder(folder):
    target_dir = os.path.join(LOCAL_UPLOAD_ROOT, folder)
    os.makedirs(target_dir, exist_ok=True)
    return target_dir


# --- JSON store helpers for Vercel Blob / Local fallback ---

def _read_json_store(name, default):
    if is_blob_enabled():
        blob_sync = _blob_sdk()
        pathname = f"_db/{name}.json"
        with _blob_lock:
            try:
                res = blob_sync.get_blob(pathname, access="public")
                return json.loads(res.body.decode("utf-8"))
            except blob_sync.BlobNotFoundError:
                return default
            except Exception as err:
                print(f"Blob JSON read warning ({name}):", err)
                return default

    os.makedirs(LOCAL_DB_DIR, exist_ok=True)
    path = os.path.join(LOCAL_DB_DIR, f"{name}.json")
    with _local_lock:
        if not os.path.exists(path):
            return default
        try:
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        except (OSError, json.JSONDecodeError):
            return default


def _write_json_store(name, data):
    payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
    if is_blob_enabled():
        blob_sync = _blob_sdk()
        pathname = f"_db/{name}.json"
        with _blob_lock:
            blob_sync.put_blob(
                pathname,
                payload,
                access="public",
                content_type="application/json",
                add_random_suffix=False,
                allow_overwrite=True,
                cache_control_max_age=0,
            )
        return

    os.makedirs(LOCAL_DB_DIR, exist_ok=True)
    path = os.path.join(LOCAL_DB_DIR, f"{name}.json")
    with _local_lock:
        with open(path, "w", encoding="utf-8") as f:
            f.write(payload.decode("utf-8"))


# --- Events repository ---

def list_events(limit=50, event_type=None, search=None):
    mode = get_storage_mode()
    if mode == "mongodb":
        query = {}
        if event_type and event_type != "all":
            query["event_type"] = event_type
        if search:
            regex = {"$regex": search, "$options": "i"}
            query["$or"] = [{"person_name": regex}, {"camera_name": regex}]
        docs = list(
            get_events_collection()
            .find(query)
            .sort("created_at", -1)
            .limit(limit)
        )
        return [_serialize_doc(doc) for doc in docs]

    items = _read_json_store("events", [])
    if event_type and event_type != "all":
        items = [item for item in items if item.get("event_type") == event_type]
    if search:
        needle = search.lower()
        items = [
            item
            for item in items
            if needle in str(item.get("person_name", "")).lower()
            or needle in str(item.get("camera_name", "")).lower()
        ]
    items.sort(key=lambda x: x.get("created_at", ""), reverse=True)
    return items[:limit]


def create_event(event_data):
    mode = get_storage_mode()
    if mode == "mongodb":
        doc = {
            **event_data,
            "created_at": datetime.now(timezone.utc),
        }
        result = get_events_collection().insert_one(doc)
        doc["_id"] = result.inserted_id
        return _serialize_doc(doc)

    items = _read_json_store("events", [])
    doc = {
        "_id": uuid.uuid4().hex,
        **event_data,
        "created_at": _now_iso(),
    }
    items.insert(0, doc)
    # Keep recent 500 events in JSON fallback to avoid unbounded growth
    _write_json_store("events", items[:500])
    return doc


def delete_event(event_id):
    mode = get_storage_mode()
    if mode == "mongodb":
        if not ObjectId.is_valid(event_id):
            return False, "Invalid event ID."
        col = get_events_collection()
        existing = col.find_one({"_id": ObjectId(event_id)})
        if not existing:
            return False, "Event not found."
        col.delete_one({"_id": ObjectId(event_id)})
        delete_image("snapshots", existing.get("snapshot_path"))
        return True, None

    items = _read_json_store("events", [])
    target = next((item for item in items if item.get("_id") == event_id), None)
    if not target:
        return False, "Event not found."
    remaining = [item for item in items if item.get("_id") != event_id]
    _write_json_store("events", remaining)
    delete_image("snapshots", target.get("snapshot_path"))
    return True, None


def clear_events():
    mode = get_storage_mode()
    if mode == "mongodb":
        col = get_events_collection()
        for doc in col.find({}, {"snapshot_path": 1}):
            delete_image("snapshots", doc.get("snapshot_path"))
        col.delete_many({})
        return

    items = _read_json_store("events", [])
    for item in items:
        delete_image("snapshots", item.get("snapshot_path"))
    _write_json_store("events", [])


# --- Family members repository ---

def _with_photo_url(member):
    item = _serialize_doc(member)
    photo = item.get("photo", "")
    if photo.startswith("http://") or photo.startswith("https://"):
        item["photo_url"] = photo
    elif photo:
        item["photo_url"] = f"/api/family-photos/{photo}"
    else:
        item["photo_url"] = None
    return item


def list_family_members():
    mode = get_storage_mode()
    if mode == "mongodb":
        docs = list(get_family_members_collection().find().sort("created_at", -1))
        return [_with_photo_url(doc) for doc in docs]

    items = _read_json_store("family_members", [])
    items.sort(key=lambda x: x.get("created_at", ""), reverse=True)
    return [_with_photo_url(item) for item in items]


def create_family_member(member_data):
    mode = get_storage_mode()
    if mode == "mongodb":
        doc = {
            **member_data,
            "created_at": datetime.now(timezone.utc),
        }
        result = get_family_members_collection().insert_one(doc)
        doc["_id"] = result.inserted_id
        return _with_photo_url(doc)

    items = _read_json_store("family_members", [])
    doc = {
        "_id": uuid.uuid4().hex,
        **member_data,
        "created_at": _now_iso(),
    }
    items.insert(0, doc)
    _write_json_store("family_members", items)
    return _with_photo_url(doc)


def update_family_member(member_id, updates):
    mode = get_storage_mode()
    if mode == "mongodb":
        if not ObjectId.is_valid(member_id):
            return None, "Invalid member ID."
        col = get_family_members_collection()
        existing = col.find_one({"_id": ObjectId(member_id)})
        if not existing:
            return None, "Family member not found."
        old_photo = existing.get("photo")
        col.update_one({"_id": ObjectId(member_id)}, {"$set": updates})
        if "photo" in updates and old_photo and old_photo != updates["photo"]:
            delete_image("family_members", old_photo)
        updated = col.find_one({"_id": ObjectId(member_id)})
        return _with_photo_url(updated), None

    items = _read_json_store("family_members", [])
    idx = next((i for i, item in enumerate(items) if item.get("_id") == member_id), None)
    if idx is None:
        return None, "Family member not found."
    old_photo = items[idx].get("photo")
    items[idx] = {**items[idx], **updates}
    _write_json_store("family_members", items)
    if "photo" in updates and old_photo and old_photo != updates["photo"]:
        delete_image("family_members", old_photo)
    return _with_photo_url(items[idx]), None


def delete_family_member(member_id):
    mode = get_storage_mode()
    if mode == "mongodb":
        if not ObjectId.is_valid(member_id):
            return False, "Invalid member ID."
        col = get_family_members_collection()
        existing = col.find_one({"_id": ObjectId(member_id)})
        if not existing:
            return False, "Family member not found."
        col.delete_one({"_id": ObjectId(member_id)})
        delete_image("family_members", existing.get("photo"))
        return True, None

    items = _read_json_store("family_members", [])
    target = next((item for item in items if item.get("_id") == member_id), None)
    if not target:
        return False, "Family member not found."
    remaining = [item for item in items if item.get("_id") != member_id]
    _write_json_store("family_members", remaining)
    delete_image("family_members", target.get("photo"))
    return True, None


# --- Settings repository ---

def get_settings():
    mode = get_storage_mode()
    if mode == "mongodb":
        try:
            doc = get_settings_collection().find_one({"_id": "global"})
            if doc:
                doc.pop("_id", None)
                return {**DEFAULT_SETTINGS, **doc}
        except PyMongoError:
            pass
        return dict(DEFAULT_SETTINGS)

    stored = _read_json_store("settings", {})
    if isinstance(stored, dict):
        return {**DEFAULT_SETTINGS, **stored}
    return dict(DEFAULT_SETTINGS)


def update_settings(updates):
    merged = {**get_settings(), **updates}
    mode = get_storage_mode()
    if mode == "mongodb":
        get_settings_collection().update_one(
            {"_id": "global"},
            {"$set": merged},
            upsert=True,
        )
        return merged

    _write_json_store("settings", merged)
    return merged
