
from ultralytics import YOLO
import cv2

class PersonDetector:
    def __init__(self):
        # Load YOLO nano model
        self.model = YOLO("yolov8n.pt")

    def detect(self, frame):
        if frame is None:
            return None, 0
          

        results = self.model(
    frame,
    classes=[0],
    conf=0.75,
    verbose=False
)
        detected_frame = results[0].plot()
        person_count = len(results[0].boxes)
        return detected_frame, person_count


person_detector = PersonDetector()
