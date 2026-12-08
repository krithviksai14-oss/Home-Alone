import base64
import json
import uuid

from flask import Blueprint, Response, jsonify, request, send_from_directory
from werkzeug.utils import secure_filename

from .camera import camera
from .config import IS_VERCEL
from .database import check_database, is_mongo_configured
from .storage import (
    clear_events,
    create_event,
    create_family_member,
    delete_event,
    delete_family_member,
    get_local_folder,
    get_settings,
    get_storage_mode,
    is_blob_enabled,
    list_events,
    list_family_members,
    save_image,
    update_family_member,
    update_settings,
    validate_image_bytes,
)

api = Blueprint("api", __name__)

ALLOWED_PHOTO_EXTENSIONS = {"jpg", "jpeg", "png", "webp"}
MAX_PHOTO_SIZE = 4 * 1024 * 1024
VALID_EVENT_TYPES = {"known_person", "unknown_person", "person_detected"}


def _parse_face_descriptor(raw):
    if raw is None or raw == "":
        return None
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return None
    if not isinstance(raw, list) or len(raw) != 128:
        return None
    try:
        return [round(float(v), 6) for v in raw]
    except (TypeError, ValueError):
        return None


def _parse_photo_upload(photo_file):
    if not photo_file or not photo_file.filename:
        return None, None, None, "Family member photo is required."

    original_name = secure_filename(photo_file.filename)
    extension = original_name.rsplit(".", 1)[-1].lower() if "." in original_name else ""
    if extension not in ALLOWED_PHOTO_EXTENSIONS:
        return None, None, None, "Only JPG, JPEG, PNG and WEBP images are allowed."

    photo_bytes = photo_file.read(MAX_PHOTO_SIZE + 1)
    if not photo_bytes:
        return None, None, None, "The uploaded photo is empty."
    if len(photo_bytes) > MAX_PHOTO_SIZE:
        return None, None, None, "Photo size must be 4 MB or less."

    content_type = validate_image_bytes(photo_bytes)
    if not content_type:
        return None, None, None, "Invalid image file."

    return photo_bytes, extension, content_type, None


def _save_snapshot_from_data_url(data_url):
    if not data_url or not isinstance(data_url, str):
        return None, None
    if "," not in data_url:
        return None, None
    header, b64_part = data_url.split(",", 1)
    if "base64" not in header:
        return None, None
    try:
        raw = base64.b64decode(b64_part, validate=True)
    except Exception:
        return None, None
    if not raw or len(raw) > MAX_PHOTO_SIZE:
        return None, None
    content_type = validate_image_bytes(raw)
    if not content_type:
        return None, None
    ext = "png" if content_type == "image/png" else "jpg"
    filename = f"{uuid.uuid4().hex}.{ext}"
    stored_ref, public_url = save_image("snapshots", filename, raw, content_type)
    resolved_url = public_url or f"/api/snapshots/{stored_ref}"
    return stored_ref, resolved_url


# HEALTH CHECK
@api.get("/health")
def health():
    mongo_ok = check_database()
    storage_mode = get_storage_mode()

    return jsonify({
        "status": "ok",
        "project": "Home Alone",
        "environment": "vercel" if IS_VERCEL else "local",
        "camera": "live" if camera.is_live() else ("browser_only" if not camera.is_available() else "offline"),
        "local_camera_available": camera.is_available(),
        "database": "connected" if mongo_ok else storage_mode,
        "storage_mode": storage_mode,
        "mongo_configured": is_mongo_configured(),
        "blob_enabled": is_blob_enabled(),
    }), 200


# SECURITY EVENTS
@api.get("/events")
def get_events():
    try:
        limit = request.args.get("limit", default=50, type=int)
        limit = max(1, min(limit, 200))
        event_type = request.args.get("event_type", default="all", type=str).strip()
        search = request.args.get("search", default="", type=str).strip()

        docs = list_events(limit=limit, event_type=event_type, search=search)
        return jsonify({"events": docs, "count": len(docs)}), 200
    except Exception as err:
        print("List events error:", err)
        return jsonify({"error": "Could not read events."}), 500


@api.post("/events")
def add_event():
    if request.content_type and "multipart/form-data" in request.content_type:
        data = request.form.to_dict()
        snapshot_file = request.files.get("snapshot")
    else:
        data = request.get_json(silent=True) or {}
        snapshot_file = None

    event_type = data.get("event_type")
    person_name = data.get("person_name") or "Unknown"
    confidence = data.get("confidence")
    if isinstance(confidence, str) and confidence.strip():
        try:
            confidence = float(confidence)
        except ValueError:
            return jsonify({"error": "Invalid confidence value."}), 400
    elif confidence == "":
        confidence = None

    camera_name = data.get("camera_name") or "Main Entrance"
    snapshot_path = data.get("snapshot_path")
    snapshot_url = data.get("snapshot_url")
    source = data.get("source") or "browser_ai"
    member_id = data.get("member_id")

    if event_type not in VALID_EVENT_TYPES:
        return jsonify({"error": "Invalid event_type."}), 400

    if confidence is not None and (
        isinstance(confidence, bool)
        or not isinstance(confidence, (int, float))
        or not 0 <= confidence <= 1
    ):
        return jsonify({"error": "Invalid confidence value."}), 400

    if snapshot_file and snapshot_file.filename:
        raw = snapshot_file.read(MAX_PHOTO_SIZE + 1)
        content_type = validate_image_bytes(raw) if raw and len(raw) <= MAX_PHOTO_SIZE else None
        if content_type:
            ext = "png" if content_type == "image/png" else "jpg"
            filename = f"{uuid.uuid4().hex}.{ext}"
            stored_ref, public_url = save_image("snapshots", filename, raw, content_type)
            snapshot_path = stored_ref
            snapshot_url = public_url or f"/api/snapshots/{stored_ref}"
    elif data.get("snapshot_data_url"):
        stored_ref, resolved_url = _save_snapshot_from_data_url(data.get("snapshot_data_url"))
        if stored_ref:
            snapshot_path = stored_ref
            snapshot_url = resolved_url

    try:
        event = create_event({
            "event_type": event_type,
            "person_name": str(person_name)[:100],
            "confidence": round(float(confidence), 4) if confidence is not None else None,
            "camera_name": str(camera_name)[:100],
            "snapshot_path": snapshot_path,
            "snapshot_url": snapshot_url,
            "source": str(source)[:40],
            "member_id": str(member_id)[:64] if member_id else None,
        })
        return jsonify({"message": "Event saved", "event": event}), 201
    except Exception as err:
        print("Create event error:", err)
        return jsonify({"error": "Could not save event."}), 500


@api.delete("/events/<event_id>")
def remove_event(event_id):
    try:
        deleted, error = delete_event(event_id)
        if not deleted:
            status = 400 if error == "Invalid event ID." else 404
            return jsonify({"error": error}), status
        return jsonify({"message": "Event deleted successfully."}), 200
    except Exception as err:
        print("Delete event error:", err)
        return jsonify({"error": "Could not delete event."}), 500


@api.delete("/events")
def remove_all_events():
    try:
        clear_events()
        return jsonify({"message": "All security events cleared."}), 200
    except Exception as err:
        print("Clear events error:", err)
        return jsonify({"error": "Could not clear events."}), 500


@api.get("/snapshots/<path:filename>")
def get_snapshot(filename):
    return send_from_directory(get_local_folder("snapshots"), filename)


# FAMILY MEMBER REGISTRATION & CRUD
@api.post("/family-members")
def add_family_member():
    name = str(request.form.get("name", "")).strip()
    relationship = str(request.form.get("relationship", "")).strip()
    photo_file = request.files.get("photo")

    if not name or not relationship:
        return jsonify({"error": "Name and relationship are required."}), 400

    photo_bytes, extension, content_type, err = _parse_photo_upload(photo_file)
    if err:
        return jsonify({"error": err}), 400

    descriptor = _parse_face_descriptor(request.form.get("face_descriptor"))
    face_registered = descriptor is not None

    photo_filename = f"{uuid.uuid4().hex}.{extension}"
    try:
        stored_ref, _ = save_image("family_members", photo_filename, photo_bytes, content_type)
        member = create_family_member({
            "name": name[:100],
            "relationship": relationship[:50],
            "photo": stored_ref,
            "face_registered": face_registered,
            "face_descriptor": descriptor,
        })
        return jsonify({
            "message": "Family member registered successfully.",
            "member": member,
        }), 201
    except Exception as error:
        print("Family registration error:", error)
        return jsonify({"error": "Could not register family member."}), 500


@api.get("/family-photos/<path:filename>")
def get_family_photo(filename):
    return send_from_directory(get_local_folder("family_members"), filename)


@api.get("/family-members")
def get_family_members():
    try:
        members = list_family_members()
        return jsonify({"members": members, "count": len(members)}), 200
    except Exception as err:
        print("List family members error:", err)
        return jsonify({"error": "Could not retrieve family members."}), 500


@api.put("/family-members/<member_id>")
def edit_family_member(member_id):
    if request.content_type and "multipart/form-data" in request.content_type:
        data = request.form.to_dict()
        photo_file = request.files.get("photo")
    else:
        data = request.get_json(silent=True) or {}
        photo_file = None

    updates = {}

    if "name" in data:
        name = str(data["name"]).strip()
        if not name:
            return jsonify({"error": "Name cannot be empty."}), 400
        updates["name"] = name[:100]

    if "relationship" in data:
        relationship = str(data["relationship"]).strip()
        if not relationship:
            return jsonify({"error": "Relationship cannot be empty."}), 400
        updates["relationship"] = relationship[:50]

    if "face_descriptor" in data:
        descriptor = _parse_face_descriptor(data.get("face_descriptor"))
        if descriptor is not None:
            updates["face_descriptor"] = descriptor
            updates["face_registered"] = True

    if photo_file and photo_file.filename:
        photo_bytes, extension, content_type, err = _parse_photo_upload(photo_file)
        if err:
            return jsonify({"error": err}), 400
        photo_filename = f"{uuid.uuid4().hex}.{extension}"
        stored_ref, _ = save_image("family_members", photo_filename, photo_bytes, content_type)
        updates["photo"] = stored_ref

    if not updates:
        return jsonify({"error": "No valid fields provided."}), 400

    try:
        updated_member, err = update_family_member(member_id, updates)
        if err:
            status = 400 if err == "Invalid member ID." else 404
            return jsonify({"error": err}), status
        return jsonify({"message": "Family member updated.", "member": updated_member}), 200
    except Exception as err:
        print("Update family member error:", err)
        return jsonify({"error": "Could not update family member."}), 500


@api.delete("/family-members/<member_id>")
def remove_family_member(member_id):
    try:
        deleted, err = delete_family_member(member_id)
        if not deleted:
            status = 400 if err == "Invalid member ID." else 404
            return jsonify({"error": err}), status
        return jsonify({"message": "Family member deleted successfully."}), 200
    except Exception as err:
        print("Delete family member error:", err)
        return jsonify({"error": "Could not delete family member."}), 500


# SETTINGS
@api.get("/settings")
def fetch_settings():
    try:
        return jsonify({"settings": get_settings()}), 200
    except Exception as err:
        print("Get settings error:", err)
        return jsonify({"error": "Could not load settings."}), 500


@api.put("/settings")
def save_settings():
    data = request.get_json(silent=True) or {}
    updates = {}

    if "camera_name" in data:
        cam_name = str(data["camera_name"]).strip()
        if cam_name:
            updates["camera_name"] = cam_name[:80]

    if "recognition_threshold" in data:
        try:
            val = float(data["recognition_threshold"])
            if 0.3 <= val <= 0.8:
                updates["recognition_threshold"] = round(val, 2)
        except (TypeError, ValueError):
            pass

    if "event_cooldown_seconds" in data:
        try:
            val = int(data["event_cooldown_seconds"])
            if 3 <= val <= 120:
                updates["event_cooldown_seconds"] = val
        except (TypeError, ValueError):
            pass

    for bool_key in ("browser_notifications", "audio_alerts", "auto_snapshot"):
        if bool_key in data and isinstance(data[bool_key], bool):
            updates[bool_key] = data[bool_key]

    try:
        saved = update_settings(updates)
        return jsonify({"message": "Settings saved.", "settings": saved}), 200
    except Exception as err:
        print("Save settings error:", err)
        return jsonify({"error": "Could not save settings."}), 500


# LOCAL OPENCV / YOLO CAMERA ROUTES (available when running locally with webcam)
@api.get("/camera/person-count")
def person_count():
    return jsonify({
        "person_count": camera.person_count,
        "status": "success",
    }), 200


@api.get("/camera/status")
def camera_status():
    if not camera.is_available():
        return jsonify({
            "status": "browser_only",
            "local_camera_available": False,
        }), 200

    if not camera.start():
        return jsonify({
            "status": "offline",
            "local_camera_available": True,
        }), 200

    frame = camera.get_frame()
    if frame is None:
        return jsonify({
            "status": "offline",
            "local_camera_available": True,
        }), 200

    return jsonify({
        "status": "live",
        "local_camera_available": True,
    }), 200


@api.get("/camera/stream")
def camera_stream():
    if not camera.is_available():
        return jsonify({
            "error": "Local server webcam is disabled in cloud deployments. Use Browser AI Camera mode."
        }), 503

    if not camera.start():
        return jsonify({"error": "Camera could not be started."}), 503

    def generate():
        try:
            while True:
                frame = camera.get_jpeg()
                if frame is None:
                    continue
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n"
                    + frame
                    + b"\r\n"
                )
        except GeneratorExit:
            camera.stop()
            return

    return Response(
        generate(),
        mimetype="multipart/x-mixed-replace; boundary=frame",
    )
