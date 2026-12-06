import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { API } from "./api";
import Modal from "./Modal";
import { t, useLanguage } from "./i18n";

export const COMMENT_MAX = 500;

// The values are the server's fixed list (backend/app/schemas/schemas.py, AIReportCreate.reason).
const reasons = () => [
  ["harmful", t("It could be harmful or unsafe")],
  ["incorrect", t("It is wrong or misleading")],
  ["inappropriate", t("It is offensive or inappropriate")],
  ["not_helpful", t("It did not help")],
  ["other", t("Something else")],
];

export function ReportDialog({ title, targetType, targetId, token, onClose, onReported }) {
  useLanguage();
  const commentId = useId();
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [status, setStatus] = useState("form"); // form | sending | sent
  const [error, setError] = useState("");

  async function submit() {
    if (!reason || status !== "form") return;
    setStatus("sending"); setError("");
    try {
      await API.aiReports.create({ target_type: targetType, target_id: targetId, reason, comment: comment.trim() || null }, token);
      setStatus("sent");
      onReported();
    } catch (e) {
      setError(e?.message || t("Something went wrong. Please try again."));
      setStatus("form");
    }
  }

  if (status === "sent") {
    return (
      <Modal dialog title={title} onClose={onClose}
        footer={<button type="button" className="btn btn-p btn-sm" onClick={onClose}>{t("Done")}</button>}>
        <p role="status" style={{ fontSize: ".85rem", color: "var(--cream)", lineHeight: 1.6, margin: 0 }}>{t("Thank you. Your report has been sent.")}</p>
        <p className="report-note">{t("Reports help make Luna's answers safer.")}</p>
      </Modal>
    );
  }

  return (
    <Modal dialog title={title} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-g btn-sm" onClick={onClose}>{t("Cancel")}</button>
        <button type="button" className="btn btn-p btn-sm" onClick={submit} disabled={!reason || status === "sending"}>
          {status === "sending" ? t("Sending…") : t("Send report")}
        </button>
      </>}>
      <fieldset className="report-reasons">
        <legend>{t("What is wrong with this answer?")}</legend>
        {reasons().map(([value, label]) => (
          <label key={value} className="report-reason">
            <input type="radio" name="report-reason" value={value} checked={reason === value} onChange={() => setReason(value)} />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>
      <div className="f">
        <label htmlFor={commentId}>{t("Add details (optional)")}</label>
        <textarea id={commentId} value={comment} maxLength={COMMENT_MAX} rows={3} onChange={e => setComment(e.target.value)} />
      </div>
      <p className="report-note">{t("A copy of this answer is sent with your report so that it can be reviewed.")}</p>
      {error && <div className="err" role="alert">{error}</div>}
    </Modal>
  );
}

// The small "Report this answer" / "Report a problem" control under one AI output, with its dialog.
// The dialog is rendered into <body>: the chat bubble it sits in is animated, and an animated ancestor
// would otherwise become the containing block of the fixed-position overlay.
export default function ReportAnswer({ label, targetType, targetId, token }) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const [reported, setReported] = useState(false);
  if (!targetId) return null;
  return (
    <div className="report-row">
      {reported
        ? <span className="report-done" role="status">{t("Reported. Thank you.")}</span>
        : <button type="button" className="report-link" onClick={() => setOpen(true)}>{label}</button>}
      {open && createPortal(
        <ReportDialog title={label} targetType={targetType} targetId={targetId} token={token}
          onClose={() => setOpen(false)} onReported={() => setReported(true)} />,
        document.body,
      )}
    </div>
  );
}
