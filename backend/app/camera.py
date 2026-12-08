import threading
from datetime import datetime, timezone

from .config import LOCAL_CAMERA_ENABLED
from .storage import create_event

try:
    import cv2
except ImportError:
    cv2 = None

_person_detector = None


def _get_person_detector():
    global _person_detector
    if _person_detector is None:
        try:
            from .person_detection import person_detector
            _person_detector = person_detector
        except Exception as err:
            print("YOLO person detector unavailable:", err)
            _person_detector = False
    return None if _person_detector is False else _person_detector


class Camera:
    def __init__(self, camera_index=0):
        self.camera_index = camera_index
        self.capture = None
        self.lock = threading.Lock()

        self.person_count = 0
        self.person_present = False
        self.absent_frame_count = 0
        self.absent_frames_required = 45

    def is_available(self):
        return LOCAL_CAMERA_ENABLED and cv2 is not None

    def is_live(self):
        return (
            self.capture is not None
            and hasattr(self.capture, "isOpened")
            and self.capture.isOpened()
        )

    def start(self):
        if not self.is_available():
            return False

        if self.is_live():
            return True

        self.capture = cv2.VideoCapture(self.camera_index, cv2.CAP_DSHOW)
        if not self.capture.isOpened():
            self.capture = cv2.VideoCapture(self.camera_index)

        if self.capture.isOpened():
            self.capture.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
            self.capture.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
            return True

        return False

    def get_frame(self):
        if not self.is_live():
            return None

        with self.lock:
            success, frame = self.capture.read()

        if success:
            return frame

        return None

    def record_person_event(self):
        try:
            create_event({
                "event_type": "person_detected",
                "person_name": "Not Identified",
                "confidence": None,
                "camera_name": "Main Entrance",
                "snapshot_path": None,
                "snapshot_url": None,
                "source": "local_yolo",
                "recorded_at": datetime.now(timezone.utc).isoformat(),
            })
        except Exception as error:
            print("Event recording error:", error)

    def get_jpeg(self):
        if cv2 is None:
            return None

        frame = self.get_frame()
        if frame is None:
            return None

        detector = _get_person_detector()
        if detector is not None:
            detected_frame, count = detector.detect(frame)
        else:
            detected_frame, count = frame, 0

        if detected_frame is None:
            return None

        self.person_count = count

        if count > 0:
            self.absent_frame_count = 0
            if not self.person_present:
                self.record_person_event()
                self.person_present = True
        else:
            if self.person_present:
                self.absent_frame_count += 1
                if self.absent_frame_count >= self.absent_frames_required:
                    self.person_present = False
                    self.absent_frame_count = 0

        success, buffer = cv2.imencode(".jpg", detected_frame)
        if success:
            return buffer.tobytes()

        return None

    def stop(self):
        if self.capture is not None:
            self.capture.release()
            self.capture = None

        self.person_present = False
        self.absent_frame_count = 0


camera = Camera()
