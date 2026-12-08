from pymongo import MongoClient
from pymongo.errors import PyMongoError

from .config import MONGO_URI, MONGO_DB_NAME

_client = None


def is_mongo_configured():
    return bool(MONGO_URI)


def get_client():
    global _client
    if not MONGO_URI:
        return None
    if _client is None:
        _client = MongoClient(
            MONGO_URI,
            serverSelectionTimeoutMS=2000,
        )
    return _client


def check_database():
    client = get_client()
    if client is None:
        return False
    try:
        client.admin.command("ping")
        return True
    except PyMongoError:
        return False


def get_events_collection():
    client = get_client()
    if client is None:
        return None
    return client[MONGO_DB_NAME]["events"]


def get_family_members_collection():
    client = get_client()
    if client is None:
        return None
    return client[MONGO_DB_NAME]["family_members"]


def get_settings_collection():
    client = get_client()
    if client is None:
        return None
    return client[MONGO_DB_NAME]["settings"]
