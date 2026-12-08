import os
from dotenv import load_dotenv

load_dotenv()

IS_VERCEL = os.getenv("VERCEL") == "1" or bool(os.getenv("VERCEL_ENV"))

# Only default to localhost MongoDB when running locally (not on Vercel)
DEFAULT_MONGO_URI = "" if IS_VERCEL else "mongodb://127.0.0.1:27017/"
MONGO_URI = os.getenv("MONGO_URI", DEFAULT_MONGO_URI).strip()
MONGO_DB_NAME = os.getenv("MONGO_DB_NAME", "home_alone").strip() or "home_alone"

BLOB_READ_WRITE_TOKEN = os.getenv("BLOB_READ_WRITE_TOKEN", "").strip()
LOCAL_CAMERA_ENABLED = os.getenv("LOCAL_CAMERA_ENABLED", "false" if IS_VERCEL else "true").lower() == "true"
