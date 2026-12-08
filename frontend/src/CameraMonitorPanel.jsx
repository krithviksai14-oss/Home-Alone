import { useEffect, useRef, useState } from "react";
import {
  Camera,
  ImagePlus,
  Play,
  Server,
  Square,
  ShieldAlert,
  UserCheck,
  Users,
} from "lucide-react";
import {
  analyzeVisualFrame,
  captureSnapshotDataUrl,
  loadAIModels,
  loadImageElement,
} from "./visionEngine";

export default function CameraMonitorPanel({
  apiBase,
  familyMembers,
  settings,
  localCameraAvailable,
  localCameraStatus,
  localPersonCount,
  onLivePersonCount,
  onEventLogged,
  onIntruderAlert,
  onAiStatusChange,
}) {
  const [mode, setMode] = useState("browser"); // "browser" | "photo" | "local"
  const [streaming, setStreaming] = useState(false);
  const [aiMessage, setAiMessage] = useState("Click Start AI Camera or Analyze Photo");
  const [cameraError, setCameraError] = useState("");
  const [liveFaces, setLiveFaces] = useState([]);
  const [liveCount, setLiveCount] = useState(0);
  const [testImageUrl, setTestImageUrl] = useState("");
  const [testBusy, setTestBusy] = useState(false);
  const [lastResult, setLastResult] = useState(null);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const testImgRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const runningFrameRef = useRef(false);
  const lastLoggedRef = useRef({});
  const familyRef = useRef(familyMembers);
  const settingsRef = useRef(settings);

  useEffect(() => {
    familyRef.current = familyMembers;
  }, [familyMembers]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const stopBrowserCamera = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext("2d");
      ctx?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
    setStreaming(false);
    setLiveFaces([]);
    setLiveCount(0);
    onLivePersonCount?.(0);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const maybeRecordSecurityEvent = async (result, sourceEl) => {
    if (!result?.primaryEvent) return;

    const currentSettings = settingsRef.current;
    const cooldownMs = (currentSettings.event_cooldown_seconds || 12) * 1000;
    const key = `${result.primaryEvent.event_type}:${result.primaryEvent.person_name}`;
    const now = Date.now();

    if (lastLoggedRef.current[key] && now - lastLoggedRef.current[key] < cooldownMs) {
      return;
    }
    lastLoggedRef.current[key] = now;

    const snapshotDataUrl =
      currentSettings.auto_snapshot && sourceEl
        ? captureSnapshotDataUrl(sourceEl, canvasRef.current)
        : null;

    try {
      const response = await fetch(`${apiBase}/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...result.primaryEvent,
          camera_name: currentSettings.camera_name || "Main Entrance",
          source: mode === "photo" ? "photo_test_ai" : "browser_ai",
          snapshot_data_url: snapshotDataUrl,
        }),
      });

      if (response.ok) {
        const data = await response.json();
        onEventLogged?.(data.event);
        if (result.primaryEvent.event_type === "unknown_person") {
          onIntruderAlert?.(data.event);
        }
      }
    } catch (err) {
      console.error("Failed to persist detection event:", err);
    }
  };

  const runDetectionTick = async () => {
    if (runningFrameRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2) return;

    runningFrameRef.current = true;
    try {
      const threshold = settingsRef.current?.recognition_threshold ?? 0.52;
      const result = await analyzeVisualFrame(video, canvas, familyRef.current, {
        threshold,
        highAccuracy: false,
      });

      setLiveCount(result.personCount);
      setLiveFaces(result.faces);
      setLastResult(result.primaryEvent);
      onLivePersonCount?.(result.personCount);

      if (result.primaryEvent) {
        await maybeRecordSecurityEvent(result, video);
      }
    } catch (err) {
      console.error("Frame analysis error:", err);
    } finally {
      runningFrameRef.current = false;
    }
  };

  const startBrowserCamera = async () => {
    setMode("browser");
    setCameraError("");
    setAiMessage("Loading AI models...");
    onAiStatusChange?.("loading");

    try {
      await loadAIModels((statusText) => setAiMessage(statusText));
      onAiStatusChange?.("ready");

      setAiMessage("Requesting webcam access...");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      setStreaming(true);
      setAiMessage("Live AI monitoring active");
      timerRef.current = setInterval(runDetectionTick, 700);
    } catch (err) {
      stopBrowserCamera();
      onAiStatusChange?.("error");
      setCameraError(
        err?.name === "NotAllowedError"
          ? "Webcam permission denied. Allow camera access or use Analyze Photo mode."
          : err?.message || "Unable to start browser webcam."
      );
      setAiMessage("Camera offline");
    }
  };

  const handleTestPhotoUpload = async (file) => {
    if (!file) return;
    stopBrowserCamera();
    setMode("photo");
    setCameraError("");
    setTestBusy(true);
    setAiMessage("Loading AI models & analyzing image...");
    onAiStatusChange?.("loading");

    if (testImageUrl) {
      URL.revokeObjectURL(testImageUrl);
    }
    const url = URL.createObjectURL(file);
    setTestImageUrl(url);

    try {
      await loadAIModels((statusText) => setAiMessage(statusText));
      onAiStatusChange?.("ready");
      const img = await loadImageElement(url);

      // Wait briefly so the preview img element mounts
      await new Promise((r) => setTimeout(r, 80));
      const canvas = canvasRef.current;
      const targetEl = testImgRef.current || img;
      const threshold = settingsRef.current?.recognition_threshold ?? 0.52;

      const result = await analyzeVisualFrame(targetEl, canvas, familyRef.current, {
        threshold,
        highAccuracy: true,
      });

      setLiveCount(result.personCount);
      setLiveFaces(result.faces);
      setLastResult(result.primaryEvent);
      onLivePersonCount?.(result.personCount);

      if (result.primaryEvent) {
        // Force immediate log for explicit test photo analysis
        const key = `${result.primaryEvent.event_type}:${result.primaryEvent.person_name}`;
        delete lastLoggedRef.current[key];
        await maybeRecordSecurityEvent(result, targetEl);
        setAiMessage(
          `Detected: ${result.primaryEvent.person_name} (${result.primaryEvent.event_type.replaceAll(
            "_",
            " "
          )})`
        );
      } else {
        setAiMessage("No person or face detected in this photo.");
      }
    } catch (err) {
      setCameraError(err.message || "Could not analyze image.");
      onAiStatusChange?.("error");
    } finally {
      setTestBusy(false);
    }
  };

  const displayedCount = mode === "local" ? localPersonCount : liveCount;
  const activeStatusLabel =
    mode === "local"
      ? localCameraStatus.toUpperCase()
      : streaming
      ? "LIVE AI"
      : mode === "photo" && testImageUrl
      ? "PHOTO TEST"
      : "STANDBY";

  return (
    <div className="panel camera-panel" id="camera">
      <div className="panel-heading">
        <div>
          <h3>
            <Camera size={19} /> Camera &amp; AI Surveillance
          </h3>
          <p>{settings.camera_name || "Main Entrance"} · Person &amp; Face Recognition</p>
        </div>

        <span
          className={`camera-status ${
            streaming || (mode === "local" && localCameraStatus === "live")
              ? "status-live"
              : ""
          }`}
        >
          <span className="small-dot"></span> {activeStatusLabel}
        </span>
      </div>

      <div className="camera-controls">
        {!streaming ? (
          <button type="button" className="btn-primary compact-btn" onClick={startBrowserCamera}>
            <Play size={14} /> Start AI Camera
          </button>
        ) : (
          <button type="button" className="btn-danger compact-btn" onClick={stopBrowserCamera}>
            <Square size={14} /> Stop Camera
          </button>
        )}

        <label className="btn-secondary compact-btn upload-label">
          <ImagePlus size={14} /> {testBusy ? "Analyzing..." : "Analyze Test Photo"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              handleTestPhotoUpload(e.target.files?.[0]);
              e.target.value = "";
            }}
            style={{ display: "none" }}
          />
        </label>

        {localCameraAvailable && (
          <button
            type="button"
            className={`btn-secondary compact-btn ${mode === "local" ? "active-mode" : ""}`}
            onClick={() => {
              stopBrowserCamera();
              setMode("local");
            }}
          >
            <Server size={14} /> Local YOLOv8 Stream
          </button>
        )}
      </div>

      {cameraError && <div className="inline-alert error">{cameraError}</div>}

      <div className="camera-screen">
        {mode === "local" ? (
          <img
            src={`${apiBase}/camera/stream`}
            alt="Local OpenCV YOLOv8 feed"
            className="camera-media"
          />
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="camera-media"
              style={{ display: streaming ? "block" : "none" }}
            />
            {mode === "photo" && testImageUrl && (
              <img
                ref={testImgRef}
                src={testImageUrl}
                alt="Test frame analysis"
                className="camera-media"
              />
            )}
            <canvas ref={canvasRef} className="camera-canvas-overlay" />

            {!streaming && !(mode === "photo" && testImageUrl) && (
              <div className="camera-placeholder">
                <Camera size={36} />
                <h3>AI Surveillance Ready</h3>
                <p>
                  Start your browser webcam for real-time person &amp; family recognition, or upload a photo to test detection.
                </p>
                <span>COCO-SSD PERSON DETECTION + 128-D FACE RECOGNITION</span>
              </div>
            )}
          </>
        )}

        <div className="camera-overlay">
          {(settings.camera_name || "MAIN ENTRANCE").toUpperCase()} · {activeStatusLabel} ·{" "}
          {displayedCount} {displayedCount === 1 ? "PERSON" : "PEOPLE"}
        </div>
      </div>

      <div className="camera-detection-bar">
        <span className="ai-note">{aiMessage}</span>
        <div className="identity-pills">
          {liveFaces.map((face, idx) => (
            <span
              key={idx}
              className={`identity-pill ${
                face.status === "known_person" ? "known" : "unknown"
              }`}
            >
              {face.status === "known_person" ? (
                <UserCheck size={12} />
              ) : (
                <ShieldAlert size={12} />
              )}
              {face.personName}
              {face.confidence ? ` (${Math.round(face.confidence * 100)}%)` : ""}
            </span>
          ))}
          {liveFaces.length === 0 && lastResult?.event_type === "person_detected" && (
            <span className="identity-pill detected">
              <Users size={12} /> Person Detected (Face Not Clear)
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
