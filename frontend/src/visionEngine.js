import * as tf from "@tensorflow/tfjs";
import * as cocoSsd from "@tensorflow-models/coco-ssd";
import * as faceapi from "@vladmandic/face-api";

let modelsPromise = null;
let cocoModel = null;
let faceModelsReady = false;

export function getAIStatus() {
  return {
    faceModelsReady,
    personDetectorReady: Boolean(cocoModel),
  };
}

export async function loadAIModels(onStatus) {
  if (modelsPromise) {
    return modelsPromise;
  }

  modelsPromise = (async () => {
    try {
      onStatus?.("Loading face recognition models...");
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri("/models"),
        faceapi.nets.ssdMobilenetv1.loadFromUri("/models"),
        faceapi.nets.faceLandmark68Net.loadFromUri("/models"),
        faceapi.nets.faceRecognitionNet.loadFromUri("/models"),
      ]);
      faceModelsReady = true;

      onStatus?.("Loading person detection model...");
      try {
        await tf.ready();
        cocoModel = await cocoSsd.load({ base: "lite_mobilenet_v2" });
      } catch (cocoErr) {
        console.warn("COCO-SSD person model fallback (face detection still active):", cocoErr);
        cocoModel = null;
      }

      onStatus?.("AI models ready");
      return getAIStatus();
    } catch (err) {
      modelsPromise = null;
      throw err;
    }
  })();

  return modelsPromise;
}

export function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load image for AI analysis."));
    img.src = src;
  });
}

export async function extractFaceDescriptorFromElement(element) {
  await loadAIModels();

  const ssdResult = await faceapi
    .detectSingleFace(element, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4 }))
    .withFaceLandmarks()
    .withFaceDescriptor();

  if (ssdResult) {
    return {
      descriptor: Array.from(ssdResult.descriptor),
      score: ssdResult.detection.score,
    };
  }

  const tinyResult = await faceapi
    .detectSingleFace(
      element,
      new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.35 })
    )
    .withFaceLandmarks()
    .withFaceDescriptor();

  if (tinyResult) {
    return {
      descriptor: Array.from(tinyResult.descriptor),
      score: tinyResult.detection.score,
    };
  }

  return null;
}

export async function extractFaceDescriptorFromFile(file) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    return await extractFaceDescriptorFromElement(img);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function matchFace(descriptor, familyMembers, threshold = 0.52) {
  let bestMember = null;
  let bestDistance = Infinity;

  for (const member of familyMembers) {
    if (!Array.isArray(member.face_descriptor) || member.face_descriptor.length !== 128) {
      continue;
    }
    const distance = faceapi.euclideanDistance(descriptor, member.face_descriptor);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestMember = member;
    }
  }

  if (bestMember && bestDistance <= threshold) {
    const confidence = Math.max(0.55, Math.min(0.99, 1 - bestDistance * 0.7));
    return {
      matched: true,
      member: bestMember,
      distance: bestDistance,
      confidence,
    };
  }

  return {
    matched: false,
    member: null,
    distance: bestDistance,
    confidence: null,
  };
}

function drawLabeledBox(ctx, box, label, color, dashed = false) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  if (dashed) {
    ctx.setLineDash([6, 4]);
  }
  ctx.strokeRect(box.x, box.y, box.width, box.height);
  ctx.setLineDash([]);

  ctx.font = "600 12px Inter, system-ui, sans-serif";
  const textWidth = ctx.measureText(label).width;
  const pillWidth = Math.max(textWidth + 14, 70);
  const pillHeight = 22;
  const labelY = box.y > pillHeight + 4 ? box.y - pillHeight - 2 : box.y + 4;

  ctx.fillStyle = color;
  ctx.fillRect(box.x, labelY, pillWidth, pillHeight);
  ctx.fillStyle = "#08101c";
  ctx.fillText(label, box.x + 7, labelY + 15);
  ctx.restore();
}

export async function analyzeVisualFrame(sourceEl, overlayCanvas, familyMembers, options = {}) {
  const { threshold = 0.52, highAccuracy = false } = options;
  await loadAIModels();

  const width = sourceEl.videoWidth || sourceEl.naturalWidth || sourceEl.width || 640;
  const height = sourceEl.videoHeight || sourceEl.naturalHeight || sourceEl.height || 480;

  if (!width || !height) {
    return { personCount: 0, personBoxes: [], faces: [], primaryEvent: null };
  }

  if (overlayCanvas.width !== width || overlayCanvas.height !== height) {
    overlayCanvas.width = width;
    overlayCanvas.height = height;
  }

  const ctx = overlayCanvas.getContext("2d");
  ctx.clearRect(0, 0, width, height);

  let personBoxes = [];
  if (cocoModel) {
    const predictions = await cocoModel.detect(sourceEl);
    personBoxes = predictions
      .filter((p) => p.class === "person" && p.score >= 0.45)
      .map((p) => ({
        x: p.bbox[0],
        y: p.bbox[1],
        width: p.bbox[2],
        height: p.bbox[3],
        score: p.score,
      }));
  }

  const detectorOptions = highAccuracy
    ? new faceapi.SsdMobilenetv1Options({ minConfidence: 0.42 })
    : new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.42 });

  const faceDetections = await faceapi
    .detectAllFaces(sourceEl, detectorOptions)
    .withFaceLandmarks()
    .withFaceDescriptors();

  for (const pBox of personBoxes) {
    drawLabeledBox(
      ctx,
      pBox,
      `Person ${Math.round(pBox.score * 100)}%`,
      "#60a5fa",
      true
    );
  }

  const faces = faceDetections.map((item) => {
    const box = item.detection.box;
    const match = matchFace(item.descriptor, familyMembers, threshold);
    const status = match.matched ? "known_person" : "unknown_person";
    const personName = match.matched ? match.member.name : "Unknown Visitor";
    const confidence = match.matched ? match.confidence : item.detection.score;

    const label = match.matched
      ? `${match.member.name} (${match.member.relationship}) ${Math.round(confidence * 100)}%`
      : `Unknown Visitor ${Math.round(confidence * 100)}%`;

    drawLabeledBox(
      ctx,
      box,
      label,
      match.matched ? "#37d99b" : "#ff6b6b",
      false
    );

    return {
      status,
      personName,
      relationship: match.member?.relationship || null,
      memberId: match.member?._id || null,
      confidence,
      distance: Number.isFinite(match.distance) ? match.distance : null,
      box,
    };
  });

  const personCount = Math.max(personBoxes.length, faces.length);

  // Determine the highest-priority security event per PFD logic:
  // unknown_person (alert) > known_person > person_detected (no clear face)
  let primaryEvent = null;
  const unknownFace = faces.find((f) => f.status === "unknown_person");
  const knownFace = faces.find((f) => f.status === "known_person");

  if (unknownFace) {
    primaryEvent = {
      event_type: "unknown_person",
      person_name: "Unknown Visitor",
      confidence: unknownFace.confidence,
      member_id: null,
    };
  } else if (knownFace) {
    primaryEvent = {
      event_type: "known_person",
      person_name: knownFace.personName,
      confidence: knownFace.confidence,
      member_id: knownFace.memberId,
    };
  } else if (personCount > 0) {
    primaryEvent = {
      event_type: "person_detected",
      person_name: "Not Identified",
      confidence: personBoxes[0]?.score ?? null,
      member_id: null,
    };
  }

  return {
    personCount,
    personBoxes,
    faces,
    primaryEvent,
  };
}

export function captureSnapshotDataUrl(sourceEl, overlayCanvas) {
  const srcWidth = sourceEl.videoWidth || sourceEl.naturalWidth || sourceEl.width || 640;
  const srcHeight = sourceEl.videoHeight || sourceEl.naturalHeight || sourceEl.height || 480;
  if (!srcWidth || !srcHeight) return null;

  const scale = Math.min(1, 640 / srcWidth);
  const outW = Math.round(srcWidth * scale);
  const outH = Math.round(srcHeight * scale);

  const temp = document.createElement("canvas");
  temp.width = outW;
  temp.height = outH;
  const ctx = temp.getContext("2d");
  ctx.drawImage(sourceEl, 0, 0, outW, outH);
  if (overlayCanvas && overlayCanvas.width > 0) {
    ctx.drawImage(overlayCanvas, 0, 0, outW, outH);
  }
  return temp.toDataURL("image/jpeg", 0.8);
}
