import { useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Edit3,
  RefreshCw,
  Trash2,
  Upload,
  UserCheck,
  AlertTriangle,
  X,
} from "lucide-react";
import {
  extractFaceDescriptorFromElement,
  extractFaceDescriptorFromFile,
  loadImageElement,
} from "./visionEngine";

export default function FamilyMembersPanel({
  apiBase,
  members,
  onMembersChanged,
  onPreviewImage,
}) {
  const [name, setName] = useState("");
  const [relationship, setRelationship] = useState("");
  const [photo, setPhoto] = useState(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const [loading, setLoading] = useState(false);
  const [statusNote, setStatusNote] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // Webcam capture modal state for registration
  const [captureOpen, setCaptureOpen] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  // Edit state
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState("");
  const [editRelationship, setEditRelationship] = useState("");
  const [editPhoto, setEditPhoto] = useState(null);
  const [reindexingId, setReindexingId] = useState(null);

  const handleFileChange = (file) => {
    setPhoto(file || null);
    if (photoPreview) {
      URL.revokeObjectURL(photoPreview);
    }
    if (file) {
      setPhotoPreview(URL.createObjectURL(file));
    } else {
      setPhotoPreview("");
    }
  };

  const startWebcamCapture = async () => {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCaptureOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setError("Could not access webcam for photo capture. Please upload an image file instead.");
    }
  };

  const stopWebcamCapture = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCaptureOpen(false);
  };

  const snapWebcamPhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const captured = new File([blob], `family-capture-${Date.now()}.jpg`, {
          type: "image/jpeg",
        });
        handleFileChange(captured);
        stopWebcamCapture();
      },
      "image/jpeg",
      0.92
    );
  };

  const registerMember = async (e) => {
    e.preventDefault();
    if (!photo) {
      setError("Please select or capture a family member photo.");
      return;
    }

    setLoading(true);
    setError("");
    setMessage("");

    try {
      setStatusNote("Analyzing face in uploaded photo...");
      let faceResult = null;
      try {
        faceResult = await extractFaceDescriptorFromFile(photo);
      } catch (aiErr) {
        console.warn("Face extraction skipped:", aiErr);
      }

      const formData = new FormData();
      formData.append("name", name.trim());
      formData.append("relationship", relationship.trim());
      formData.append("photo", photo);
      if (faceResult?.descriptor) {
        formData.append("face_descriptor", JSON.stringify(faceResult.descriptor));
      }

      setStatusNote("Saving family member...");
      const response = await fetch(`${apiBase}/family-members`, {
        method: "POST",
        body: formData,
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Registration failed");
      }

      setName("");
      setRelationship("");
      handleFileChange(null);
      const fileInput = document.getElementById("family-photo");
      if (fileInput) fileInput.value = "";

      if (faceResult?.descriptor) {
        setMessage(
          `Registered ${data.member?.name} with AI face recognition (${Math.round(
            faceResult.score * 100
          )}% face clarity).`
        );
      } else {
        setMessage(
          `Registered ${data.member?.name}, but no clear front-facing face was detected in that photo. You can update the photo or click Re-index.`
        );
      }

      await onMembersChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setStatusNote("");
    }
  };

  const startEditing = (member) => {
    setEditingId(member._id);
    setEditName(member.name || "");
    setEditRelationship(member.relationship || "");
    setEditPhoto(null);
    setError("");
    setMessage("");
  };

  const saveEdit = async (memberId) => {
    setLoading(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("name", editName.trim());
      formData.append("relationship", editRelationship.trim());

      if (editPhoto) {
        setStatusNote("Extracting face from updated photo...");
        const faceResult = await extractFaceDescriptorFromFile(editPhoto).catch(() => null);
        formData.append("photo", editPhoto);
        if (faceResult?.descriptor) {
          formData.append("face_descriptor", JSON.stringify(faceResult.descriptor));
        }
      }

      const response = await fetch(`${apiBase}/family-members/${memberId}`, {
        method: "PUT",
        body: formData,
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Update failed");
      }

      setEditingId(null);
      setEditPhoto(null);
      setMessage("Family member updated.");
      await onMembersChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setStatusNote("");
    }
  };

  const reindexFace = async (member) => {
    if (!member.photo_url) return;
    setReindexingId(member._id);
    setError("");
    setMessage("");
    try {
      const img = await loadImageElement(member.photo_url);
      const faceResult = await extractFaceDescriptorFromElement(img);
      if (!faceResult?.descriptor) {
        throw new Error(
          `No clear face detected in ${member.name}'s photo. Please edit and upload a clearer front-facing photo.`
        );
      }
      const response = await fetch(`${apiBase}/family-members/${member._id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ face_descriptor: faceResult.descriptor }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not index face");
      }
      setMessage(`AI face embedding indexed for ${member.name}.`);
      await onMembersChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setReindexingId(null);
    }
  };

  const deleteMember = async (member) => {
    if (!window.confirm(`Remove ${member.name} from authorized family members?`)) {
      return;
    }
    try {
      const response = await fetch(`${apiBase}/family-members/${member._id}`, {
        method: "DELETE",
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Delete failed");
      }
      setMessage(`${member.name} deleted successfully.`);
      await onMembersChanged?.();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="family-panel">
      <form onSubmit={registerMember} className="family-form">
        <div className="form-row-two">
          <input
            type="text"
            className="input-field"
            placeholder="Full name (e.g., Alex Morgan)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={100}
          />
          <input
            type="text"
            className="input-field"
            placeholder="Relationship (Father, Sister...)"
            value={relationship}
            onChange={(e) => setRelationship(e.target.value)}
            required
            maxLength={50}
          />
        </div>

        <div className="photo-upload-row">
          <label htmlFor="family-photo" className="btn-secondary upload-label">
            <Upload size={14} /> {photo ? "Change Photo" : "Upload Face Photo"}
          </label>
          <input
            id="family-photo"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
            style={{ display: "none" }}
          />
          <button
            type="button"
            className="btn-secondary"
            onClick={startWebcamCapture}
          >
            <Camera size={14} /> Capture via Webcam
          </button>
        </div>

        {photoPreview && (
          <div className="photo-preview-box">
            <img src={photoPreview} alt="Selected family member" />
            <div>
              <strong>{photo?.name}</strong>
              <span>Front-facing photo improves recognition accuracy</span>
            </div>
          </div>
        )}

        <button type="submit" className="btn-primary" disabled={loading}>
          <UserCheck size={15} />{" "}
          {loading ? statusNote || "Registering..." : "Register Family Member"}
        </button>
      </form>

      {captureOpen && (
        <div className="capture-box">
          <div className="capture-header">
            <span>Look at the camera &amp; click Snap</span>
            <button type="button" className="icon-mini" onClick={stopWebcamCapture}>
              <X size={14} />
            </button>
          </div>
          <video ref={videoRef} autoPlay playsInline muted className="capture-video" />
          <div className="capture-actions">
            <button type="button" className="btn-primary" onClick={snapWebcamPhoto}>
              <Camera size={14} /> Snap Photo
            </button>
            <button type="button" className="btn-secondary" onClick={stopWebcamCapture}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && <div className="inline-alert error">{error}</div>}
      {message && <div className="inline-alert success">{message}</div>}

      <div className="members-list-header">
        <h4>Authorized Family ({members.length})</h4>
        <span>
          {members.filter((m) => m.face_registered).length} face-indexed
        </span>
      </div>

      {members.length === 0 ? (
        <p className="muted-note">
          No family members registered yet. Register at least one person to enable known vs. unknown visitor classification.
        </p>
      ) : (
        <div className="members-list">
          {members.map((member) => {
            const isEditing = editingId === member._id;
            return (
              <div className="member-card" key={member._id}>
                <div className="member-left">
                  {member.photo_url ? (
                    <img
                      src={member.photo_url}
                      alt={member.name}
                      className="member-avatar"
                      onClick={() =>
                        onPreviewImage?.({
                          url: member.photo_url,
                          title: `${member.name} (${member.relationship})`,
                        })
                      }
                    />
                  ) : (
                    <div className="member-avatar placeholder">
                      {member.name?.[0]?.toUpperCase() || "?"}
                    </div>
                  )}

                  {isEditing ? (
                    <div className="member-edit-fields">
                      <input
                        type="text"
                        className="input-field compact-input"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                      />
                      <input
                        type="text"
                        className="input-field compact-input"
                        value={editRelationship}
                        onChange={(e) => setEditRelationship(e.target.value)}
                      />
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => setEditPhoto(e.target.files?.[0] || null)}
                        className="tiny-file"
                      />
                    </div>
                  ) : (
                    <div className="member-meta">
                      <strong>{member.name}</strong>
                      <span>{member.relationship}</span>
                      <div
                        className={`face-badge ${
                          member.face_registered ? "indexed" : "unindexed"
                        }`}
                      >
                        {member.face_registered ? (
                          <>
                            <CheckCircle2 size={11} /> AI Face Indexed
                          </>
                        ) : (
                          <>
                            <AlertTriangle size={11} /> Photo Only (Needs Face Index)
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <div className="member-actions">
                  {isEditing ? (
                    <>
                      <button
                        type="button"
                        className="btn-mini primary"
                        disabled={loading}
                        onClick={() => saveEdit(member._id)}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn-mini"
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      {!member.face_registered && member.photo_url && (
                        <button
                          type="button"
                          className="btn-mini"
                          disabled={reindexingId === member._id}
                          onClick={() => reindexFace(member)}
                          title="Extract 128-D face embedding from stored photo"
                        >
                          <RefreshCw size={12} />{" "}
                          {reindexingId === member._id ? "Indexing..." : "Index"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-mini"
                        onClick={() => startEditing(member)}
                        title="Edit family member"
                      >
                        <Edit3 size={12} />
                      </button>
                      <button
                        type="button"
                        className="btn-mini danger"
                        onClick={() => deleteMember(member)}
                        title="Delete family member"
                      >
                        <Trash2 size={12} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
