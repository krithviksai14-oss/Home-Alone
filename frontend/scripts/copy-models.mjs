import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "..");
const srcDir = path.join(frontendDir, "node_modules", "@vladmandic", "face-api", "model");
const destDir = path.join(frontendDir, "public", "models");

const prefixes = [
  "tiny_face_detector_model",
  "ssd_mobilenetv1_model",
  "face_landmark_68_model",
  "face_recognition_model",
];

if (fs.existsSync(srcDir)) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const file of fs.readdirSync(srcDir)) {
    if (prefixes.some((p) => file.startsWith(p))) {
      fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
    }
  }
  console.log("Copied face-api models to public/models.");
} else {
  console.warn("face-api model directory not found, skipping copy.");
}
