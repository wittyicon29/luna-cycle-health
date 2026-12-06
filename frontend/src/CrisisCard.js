import { t, useLanguage } from "./i18n";

// Shown under a Luna reply when the server's crisis check fired (the reply carries
// `support: { kind: "crisis", helpline }`). The helpline number always comes from the server, which keeps
// it in one constant (backend/app/core/config.py, TELE_MANAS_HELPLINE); it is never written in this file.
const HELPLINE = /^\d{3,15}$/;

export default function CrisisCard({ support, onDismiss }) {
  useLanguage();
  if (!support || support.kind !== "crisis" || !HELPLINE.test(support.helpline || "")) return null;
  return (
    <div className="support-card" role="group" aria-label={t("You don't have to carry this alone")}>
      <div className="support-title">{t("You don't have to carry this alone")}</div>
      {/* i18n-note: Tele-MANAS is written टेली-मानस; the facts (free, government, 24 hours, Hindi and English) must stay exact */}
      <p className="support-body">{t("Tele-MANAS is a free government helpline, open 24 hours, in Hindi and English.")}</p>
      <div className="support-actions">
        <a className="btn btn-p btn-sm" href={`tel:${support.helpline}`}>{t("Call {number}", { number: support.helpline })}</a>
        <button type="button" className="btn btn-g btn-sm" onClick={onDismiss}>{t("Not now")}</button>
      </div>
    </div>
  );
}
