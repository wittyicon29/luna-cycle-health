import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import LandingPage from "./LandingPage";
import { API } from "./api";
import ConsentCheckboxes from "./ConsentCheckboxes";
import { saveGoogleConsent } from "./consentFlags";
import { isNative } from "./platform";
import { signInWithGoogleNative } from "./nativeGoogle";
import { newGoogleState, buildGoogleRedirect } from "./googleState";
import useConsents from "./useConsents";
import RequiredConsentScreen from "./RequiredConsentScreen";
import AiConsentModal from "./AiConsentModal";
import Modal from "./Modal";
import CrisisCard from "./CrisisCard";
import ReportAnswer from "./ReportAnswer";
import BillingProvider from "./billing/BillingProvider";
import useBilling from "./billing/useBilling";
import Paywall from "./billing/Paywall";
import PlanRow from "./billing/PlanRow";
import PrivacyPanel from "./PrivacyPanel";
import RemindersPanel from "./RemindersPanel";
import AppearancePanel from "./AppearancePanel";
import PlayfulSettings from "./playful/PlayfulSettings";
import LanguageSwitcher from "./i18n/LanguageSwitcher";
import { t, tn, useLanguage, intlLocale, dateLocale } from "./i18n";
import { translateServer } from "./serverMessages";
import { getAppearance } from "./launcherAppearance";
import { useReminders } from "./useReminders";
import { loadPrefs, savePrefs } from "./reminderPrefs";
import { teardownReminders } from "./reminderScheduler";
import PeriodDelete from "./PeriodDelete";
import CalendarScreen from "./CalendarScreen";
import DaySheet from "./DaySheet";
import { SYMPTOMS_LIST, symptomLabel, flowLabel } from "./symptoms";
import TodayCard from "./home/TodayCard";
import DockIcon from "./playful/DockIcon";
import Companion, { companionMood } from "./playful/Companion";
import { FogLayer } from "./playful/FogLayer";
import { firstLoggedDate, coveredDates, fogRuns } from "./playful/fog";
import { injectPlayfulStyles } from "./playful/playfulStyles";
import { usePlayful } from "./playful/playfulPrefs";
import { addDays } from "./calendarGrid";
import { localDateString, formatLongDate } from "./localDate";
import { getAccessToken, getEmail, setSession, clearSession } from "./tokenStore";
import OfflineProvider from "./offline/OfflineProvider";
import { useOffline, useOfflineData } from "./offline/useOffline";
import { clearOfflineData } from "./offline/store";

// ─── PHASE CONFIG ─────────────────────────────────────────────────────────────
const PHASES = {
  menstrual: { name: "Menstrual", territory: "The Valley", days: "Days 1–5", color: "#F28BA0", bg: "#2A1020", glow: "rgba(242, 130, 160, 0.12)", border: "#FF5C7A", muted: "#FFAFC0", icon: "🩸", tip: "Rest, warmth & gentle movement. Your body is releasing and renewing." },
  follicular: { name: "Follicular", territory: "The Ascent", days: "Days 6–13", color: "#64DCB4", bg: "#0E2420", glow: "rgba(100, 220, 180, 0.10)", border: "#2EC4A0", muted: "#A0F0D8", icon: "🌱", tip: "Energy rises. Perfect for new projects, social activities and bold decisions." },
  ovulation: { name: "Ovulation", territory: "The Summit", days: "Day 14±", color: "#FFC84A", bg: "#221800", glow: "rgba(255, 200, 80, 0.10)", border: "#FFAA00", muted: "#FFE0A0", icon: "✨", tip: "Energy and confidence often peak around now. Notice how your body feels." },
  luteal: { name: "Luteal", territory: "The Return", days: "Days 15–28", color: "#AA8CF0", bg: "#180F30", glow: "rgba(170, 140, 240, 0.12)", border: "#8860E0", muted: "#D0C0FF", icon: "🌙", tip: "Turn inward. Good for reflection, creative depth, and completing things." },
  unknown: { name: "Uncharted", territory: "Uncharted", days: "—", color: "#A889C0", bg: "#241539", glow: "rgba(168, 137, 192, 0.15)", border: "#3D2860", muted: "#7A5C90", icon: "·", tip: "Log a period to calibrate your journey map." },
};

function getPhaseForCycleDay(day, len = 28) {
  if (day <= 0) return "unknown";
  const d = ((day - 1) % len) + 1;
  if (d <= 5) return "menstrual";
  if (d <= Math.round(len * 0.46)) return "follicular";
  if (d <= Math.round(len * 0.57)) return "ovulation";
  return "luteal";
}

// Display text for a phase key. PHASES keeps the English strings as data (and the colours); the screens show these.
function phaseText(key) {
  switch (key) {
    // i18n-note: phase names use माहवारी / फॉलिक्युलर / ओव्यूलेशन / ल्यूटियल (the transliterated medical terms are what Hindi health apps show); territory names (घाटी, चढ़ाई, शिखर, वापसी) are literal
    // i18n-note: the tip says the body is "releasing and renewing"; kept close to literal and non-clinical
    case "menstrual": return { name: t("Menstrual"), territory: t("The Valley"), days: t("Days 1–5"), tip: t("Rest, warmth & gentle movement. Your body is releasing and renewing.") };
    case "follicular": return { name: t("Follicular"), territory: t("The Ascent"), days: t("Days 6–13"), tip: t("Energy rises. Perfect for new projects, social activities and bold decisions.") };
    case "ovulation": return { name: t("Ovulation"), territory: t("The Summit"), days: t("Day 14±"), tip: t("Energy and confidence often peak around now. Notice how your body feels.") };
    case "luteal": return { name: t("Luteal"), territory: t("The Return"), days: t("Days 15–28"), tip: t("Turn inward. Good for reflection, creative depth, and completing things.") };
    // i18n-note: "Uncharted" (a map not yet drawn) is अज्ञात (unknown); unsure whether "अनदेखा" or "अज्ञात" reads better
    default: return { name: t("Uncharted"), territory: t("Uncharted"), days: PHASES.unknown.days, tip: t("Log a period to calibrate your journey map.") };
  }
}

function buildTimeline(periods, avgCycle = 28) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const BACK = 90, FWD = 60;
  const sorted = [...periods].sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
  const last = sorted[0];
  return Array.from({ length: BACK + FWD }, (_, i) => {
    const date = new Date(today); date.setDate(today.getDate() - BACK + i); date.setHours(0, 0, 0, 0);
    let phase = "unknown", cycleDay = null;
    if (last) {
      const ref = new Date(last.start_date); ref.setHours(0, 0, 0, 0);
      const diff = Math.round((date - ref) / 86400000);
      cycleDay = diff >= 0 ? (diff % avgCycle) + 1 : avgCycle - (Math.abs(diff) % avgCycle || avgCycle);
      if (cycleDay <= 0) cycleDay += avgCycle;
      phase = getPhaseForCycleDay(cycleDay, avgCycle);
    }
    const loggedPeriod = sorted.find(p => {
      const ps = new Date(p.start_date); ps.setHours(0, 0, 0, 0);
      const pe = p.end_date ? new Date(p.end_date) : null; if (pe) pe.setHours(0, 0, 0, 0);
      return date >= ps && (!pe || date <= pe);
    });
    const isPeriodStart = sorted.some(p => { const ps = new Date(p.start_date); ps.setHours(0, 0, 0, 0); return ps.getTime() === date.getTime(); });
    const isToday = date.getTime() === today.getTime();
    const isFuture = date > today;
    const isPredictedPeriodStart = isFuture && phase === "menstrual" && (i === 0 || getPhaseForCycleDay(cycleDay - 1, avgCycle) !== "menstrual");
    return { date, phase, cycleDay, loggedPeriod, isPeriodStart, isToday, isFuture, isPredictedPeriodStart, index: i };
  });
}

// Simple stats to explain period patterns in plain language
function computePeriodStats(periods) {
  if (!Array.isArray(periods) || periods.length === 0) return null;
  const sorted = [...periods].sort((a, b) => new Date(a.start_date) - new Date(b.start_date));
  const count = sorted.length;

  const diffDays = (a, b) => Math.round((b - a) / 86400000);

  const cycleLengths = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = new Date(sorted[i - 1].start_date);
    const curr = new Date(sorted[i].start_date);
    cycleLengths.push(diffDays(prev, curr));
  }

  const durations = sorted
    .filter(p => p.end_date)
    .map(p => {
      const s = new Date(p.start_date);
      const e = new Date(p.end_date);
      return diffDays(s, e) + 1;
    });

  const painValues = sorted
    .map(p => p.pain_level)
    .filter(v => typeof v === "number" && !Number.isNaN(v));

  const avg = arr => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null);
  const avgCycle = cycleLengths.length ? Math.round(avg(cycleLengths)) : null;
  const minCycle = cycleLengths.length ? Math.min(...cycleLengths) : null;
  const maxCycle = cycleLengths.length ? Math.max(...cycleLengths) : null;

  const avgDuration = durations.length ? Math.round(avg(durations)) : null;
  const minDuration = durations.length ? Math.min(...durations) : null;
  const maxDuration = durations.length ? Math.max(...durations) : null;

  const avgPain = painValues.length ? Number(avg(painValues).toFixed(1)) : null;

  const flowCounts = {};
  sorted.forEach(p => {
    if (p.flow_intensity) {
      flowCounts[p.flow_intensity] = (flowCounts[p.flow_intensity] || 0) + 1;
    }
  });
  const flowEntries = Object.entries(flowCounts);
  const commonFlow = flowEntries.length
    ? flowEntries.sort((a, b) => b[1] - a[1])[0][0]
    : null;

  return {
    count,
    avgCycle,
    minCycle,
    maxCycle,
    avgDuration,
    minDuration,
    maxDuration,
    avgPain,
    commonFlow,
  };
}

// ─── STYLES ───────────────────────────────────────────────────────────────────
const STYLES = `
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{
  --bg:#1A0F2E;--s1:#241539;--s2:#2E1D45;--s3:#3D2860;
  --border:#3D2860;--border-h:#4A3575;
  --cream:#F5EEF8;--muted:#A889C0;--muted-h:#7A5C90;--r:8px;
  --cta:#FF6B8A;--cta-hover:#FF4D70;
}
body{font-family:'Outfit','Noto Sans Devanagari',sans-serif;background:var(--bg);color:var(--cream);height:100vh;overflow:hidden;-webkit-font-smoothing:antialiased;font-size:14px;line-height:1.6}
#root{height:100vh;display:flex;flex-direction:column}
::-webkit-scrollbar{width:3px;height:3px}
::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.08);border-radius:2px}

/* AUTH */
.auth-wrap{height:100%;min-height:0;background:var(--bg);display:flex;align-items:flex-start;justify-content:center;position:relative;padding:1rem;overflow:hidden;overflow:clip;overflow-x:clip;overflow-y:auto}
.auth-orb{position:absolute;border-radius:50%;filter:blur(120px);pointer-events:none;animation:orbIn 1.5s ease both}
.auth-orb-a{width:500px;height:500px;background:radial-gradient(circle,rgba(196,84,74,0.18),transparent 70%);top:-100px;right:-100px;animation-delay:.2s}
.auth-orb-b{width:400px;height:400px;background:radial-gradient(circle,rgba(124,102,192,0.12),transparent 70%);bottom:-80px;left:-80px;animation-delay:.5s}
@keyframes orbIn{from{opacity:0}to{opacity:1}}
.auth-card{margin:auto;position:relative;z-index:1;width:100%;max-width:380px;background:var(--s1);border:1px solid var(--border);padding:2.5rem;border-radius:12px;box-shadow:0 24px 80px rgba(0,0,0,0.5);animation:cardIn .5s cubic-bezier(.4,0,.2,1) both}
@keyframes cardIn{from{opacity:0;transform:translateY(20px) scale(.98)}to{opacity:1;transform:none}}
.auth-logo{text-align:center;margin-bottom:2rem}
.auth-moon{display:block;font-size:2.2rem;margin-bottom:.5rem;animation:moonFloat 4s ease-in-out infinite}
@keyframes moonFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
.auth-logo h1{font-family:'Cormorant Garamond','Noto Sans Devanagari',serif;font-size:2rem;font-weight:500;color:var(--cream);letter-spacing:.02em}
.auth-logo p{font-size:.7rem;color:var(--muted);letter-spacing:.1em;text-transform:uppercase;margin-top:.3rem}
.auth-tabs{display:flex;gap:.3rem;margin-bottom:1.8rem}
.auth-tab{flex:1;padding:.55rem;background:transparent;border:1px solid transparent;color:var(--muted);font-family:'Outfit','Noto Sans Devanagari',sans-serif;font-size:.75rem;letter-spacing:.05em;text-transform:uppercase;cursor:pointer;border-radius:6px;transition:all .2s}
.auth-tab.on{color:#FF8A80;border-color:rgba(196,84,74,.3);background:rgba(196,84,74,.07)}
.auth-tab:not(.on):hover{color:var(--cream)}
.pw-wrap{position:relative}
.f .pw-wrap input{padding-right:3rem}
.pw-toggle{position:absolute;top:50%;right:0;transform:translateY(-50%);width:44px;height:44px;display:flex;align-items:center;justify-content:center;background:transparent;border:none;color:var(--muted);cursor:pointer;font-size:1rem;border-radius:var(--r)}
.pw-toggle:hover{color:var(--cream)}
.pw-toggle:focus-visible{outline:2px solid #FF8A80;outline-offset:-2px}
.pw-hint{font-size:.65rem;color:var(--muted);margin-top:.3rem}
.legal-link{color:#E8A09A;text-decoration:underline}
.legal-link:hover{color:#FFC1BB}

/* FORM */
.f{margin-bottom:1rem}
.f label{display:block;font-size:.65rem;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin-bottom:.35rem;font-weight:500}
.f input,.f select,.f textarea{width:100%;background:rgba(255,255,255,.04);border:1px solid var(--border);color:var(--cream);padding:.62rem .85rem;font-family:'Outfit','Noto Sans Devanagari',sans-serif;font-size:.82rem;outline:none;border-radius:var(--r);transition:border-color .2s,box-shadow .2s,background .2s;appearance:none}
.f input:focus,.f select:focus,.f textarea:focus{border-color:rgba(196,84,74,.5);background:rgba(255,255,255,.06);box-shadow:0 0 0 3px rgba(196,84,74,.1)}
.f input:hover:not(:focus),.f select:hover:not(:focus){border-color:var(--border-h)}
.f textarea{resize:vertical;min-height:70px}
.f select option{background:var(--s1)}
.f-row{display:grid;grid-template-columns:1fr 1fr;gap:.75rem}

/* Fix checkbox and range controls in questionnaire */
.f input[type="checkbox"]{
  width:auto;
  padding:0;
  margin:0;
  margin-right:.35rem;
  border:none;
  background:transparent;
  appearance:auto;
  cursor:pointer;
}
.f input[type="range"]{
  width:100%;
  padding:0;
  margin-top:.25rem;
  background:transparent;
  border:none;
  appearance:auto;
}

/* BUTTONS */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;padding:.62rem 1.2rem;font-family:'Outfit','Noto Sans Devanagari',sans-serif;font-size:.78rem;font-weight:500;cursor:pointer;border:none;border-radius:var(--r);transition:all .2s cubic-bezier(.4,0,.2,1);user-select:none}
.btn:active:not(:disabled){transform:scale(.97)}
.btn-p{background:#FF6B8A;color:#fff;box-shadow:0 0 20px rgba(255, 107, 138, 0.45)}
.btn-p:hover:not(:disabled){background:#FF4D70;transform:translateY(-1px)}
.btn-p:disabled{opacity:.4;cursor:not-allowed}
.btn-g{background:transparent;border:1px solid var(--border);color:var(--muted)}
.btn-g:hover:not(:disabled){border-color:var(--border-h);color:var(--cream);background:var(--s2)}
.btn-g:disabled{opacity:.4;cursor:not-allowed}
.btn-full{width:100%}
.btn-ico{margin-right:.6rem}
.btn-sm{padding:.4rem .85rem;font-size:.72rem;min-height:44px}
.err{font-size:.75rem;color:#FF6B8A;padding:.55rem .8rem;background:rgba(255,107,138,0.1);border:1px solid rgba(255,107,138,0.3);border-radius:6px;margin-top:.5rem;animation:feedIn .2s ease}
@keyframes feedIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
.spinner{display:inline-block;width:14px;height:14px;border:2px solid rgba(255,107,138,0.3);border-top-color:#FF6B8A;border-radius:50%;animation:spin .6s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.loading-c{display:flex;align-items:center;justify-content:center;gap:.75rem;padding:3rem;color:var(--muted);font-size:.78rem}

/* TOPBAR */
.topbar{height:48px;flex-shrink:0;display:flex;align-items:center;justify-content:space-between;padding:0 .75rem;background:#0F081A;border-bottom:1px solid var(--border);z-index:20}
.tlogo{font-family:'Cormorant Garamond','Noto Sans Devanagari',serif;font-size:1.35rem;font-weight:500;color:var(--cream);letter-spacing:.02em;display:flex;align-items:center;gap:.5rem}
.tlogo .m{display:inline-block;animation:moonFloat 4s ease-in-out infinite}
.phase-pill{display:flex;align-items:center;gap:.4rem;padding:.28rem .7rem;border-radius:100px;font-size:.72rem;font-weight:500;letter-spacing:.03em;border:1px solid;white-space:nowrap;transition:all .4s;min-width:0;max-width:100%}
.phase-pill-lbl{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.avatar-btn{width:44px;height:44px;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:.75rem;font-weight:600;color:#fff;border:none;transition:transform .2s,box-shadow .2s;flex-shrink:0}
.avatar-btn:hover{transform:scale(1.08)}
.avatar-wrap{position:relative;flex-shrink:0}
.avatar-dot{position:absolute;top:6px;right:6px;width:10px;height:10px;border-radius:50%;background:#FF6B8A;border:2px solid #0F081A;pointer-events:none}
@media(max-width:400px){.tlogo-word{display:none}}

/* JOURNEY CANVAS */
.j-canvas{flex:1;overflow:hidden;position:relative;isolation:isolate;background:var(--bg)}
.j-scroll{width:100%;height:100%;overflow-x:auto;overflow-y:hidden;cursor:grab;user-select:none}
.j-empty{position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem;padding:1rem;text-align:center;pointer-events:none;font-family:'Cormorant Garamond','Noto Sans Devanagari',serif;font-size:1.3rem;color:var(--cream)}
.j-empty p{background:rgba(26,15,46,.85);background:color-mix(in srgb,var(--bg) 85%,transparent);padding:.6rem 1rem;border-radius:12px;max-width:100%}
.j-empty .btn{pointer-events:auto;min-height:44px}
.j-scroll:active{cursor:grabbing}
.j-inner{height:100%;position:relative;display:flex;flex-direction:column}

/* Month row */
.month-row{position:absolute;top:0;left:0;height:18px;z-index:6;background:none;border:none;pointer-events:none}
.month-lbl{position:absolute;bottom:auto;top:3px;font-size:.58rem;color:var(--muted);font-weight:500;letter-spacing:.1em;text-transform:uppercase;font-family:'Fira Code','Noto Sans Devanagari',monospace;padding-left:6px}

/* Terrain */
.terrain{flex:1;position:relative;overflow:hidden}
.phase-bg{position:absolute;top:0;bottom:0;transition:background .3s}
.phase-sep{position:absolute;top:0;bottom:0;width:1px;background:rgba(255,255,255,.1);pointer-events:none;z-index:2}
.phase-sep-lbl{position:absolute;top:22px;font-size:.58rem;letter-spacing:.07em;text-transform:uppercase;font-weight:500;white-space:nowrap;z-index:6;padding:2px 7px;border-radius:3px;backdrop-filter:blur(4px);pointer-events:none;left:5px}
.week-sep{position:absolute;top:0;bottom:0;width:1px;background:rgba(255,255,255,.03);pointer-events:none;z-index:1}
.road{position:absolute;left:0;right:0;height:2px;top:50%;transform:translateY(-50%);background:rgba(255,255,255,.05);z-index:1}
.p-dot{position:absolute;border-radius:50%;z-index:10;top:50%;transform:translate(-50%,-50%);cursor:pointer;transition:transform .2s,box-shadow .2s}
.p-dot::before{content:"";position:absolute;inset:-20px;border-radius:50%}
.p-dot:hover{transform:translate(-50%,-50%) scale(1.6)}

/* Today beacon */
.beacon{position:absolute;top:0;bottom:0;width:2px;z-index:15;pointer-events:none}
.beacon-line{position:absolute;top:0;bottom:0;left:0;width:2px;animation:bPulse 2.5s ease-in-out infinite}
@keyframes bPulse{0%,100%{opacity:.6}50%{opacity:1}}
.beacon-dot{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:13px;height:13px;border-radius:50%;z-index:16}
.beacon-dot.calm::after{display:none}
.beacon-dot::after{content:'';position:absolute;inset:-7px;border-radius:50%;animation:ring 2.5s ease-in-out infinite;border:1.5px solid;opacity:0}
@keyframes ring{0%{transform:scale(1);opacity:.5}100%{transform:scale(3);opacity:0}}
.beacon-lbl{position:absolute;bottom:calc(50% + 15px);left:50%;transform:translateX(-50%);font-size:.58rem;font-family:'Fira Code','Noto Sans Devanagari',monospace;font-weight:500;letter-spacing:.06em;text-transform:uppercase;padding:2px 7px;border-radius:3px;white-space:nowrap;pointer-events:none}

/* Predicted stripe */
.pred-stripe{position:absolute;top:0;bottom:0;pointer-events:none;background:repeating-linear-gradient(90deg,rgba(196,84,74,.07) 0,rgba(196,84,74,.07) 6px,transparent 6px,transparent 14px);z-index:3;border-left:1px dashed rgba(196,84,74,.28)}

/* Phase hover card */
.ph-card{position:absolute;z-index:25;bottom:12px;background:var(--s1);border:1px solid var(--border);border-radius:10px;padding:.95rem 1.1rem;box-shadow:0 8px 32px rgba(0,0,0,.5);min-width:210px;max-width:270px;animation:cardIn .2s ease;pointer-events:none}
.ph-card-title{font-family:'Cormorant Garamond','Noto Sans Devanagari',serif;font-size:1.1rem;letter-spacing:.01em;margin-bottom:.2rem;color:var(--cream)}
.ph-card-sub{font-size:.62rem;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin-bottom:.55rem;font-weight:500}
.ph-card-tip{font-size:.77rem;color:var(--cream);line-height:1.6;opacity:.85}

/* Marker detail card */
.mk-card{position:absolute;z-index:25;background:var(--s1);border:1px solid var(--border);border-radius:10px;padding:.95rem 1.1rem;box-shadow:0 8px 32px rgba(0,0,0,.5);min-width:195px;width:max-content;max-width:min(280px,calc(100vw - 16px));white-space:normal;overflow-wrap:anywhere;animation:cardIn .2s ease}
.mk-card-close{position:absolute;top:0;right:0;background:none;border:none;color:var(--muted);cursor:pointer;font-size:1rem;line-height:1;transition:color .2s;min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center}
.mk-card-close:hover{color:var(--cream)}
.mk-card-head{padding-right:48px}

/* STAT ITEMS (inside the Today card) */
.st-item{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;border-right:1px solid var(--border)}
.st-item:last-child{border-right:none}
.st-val{font-family:'Outfit','Noto Sans Devanagari',sans-serif;font-variant-numeric:lining-nums;font-size:1.4rem;line-height:1;letter-spacing:.01em;color:#FF8FAA}
.st-val-phase{font-size:.85rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.st-lbl{font-size:.58rem;color:#7A5C90;text-transform:uppercase;letter-spacing:.1em;margin-top:2px;font-weight:500}
.vh{position:absolute !important;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.today-card{position:relative;flex-shrink:0;background:#120A22;border-top:1px solid var(--border);padding:4px 8px 2px;min-width:0}
.today-sum{cursor:pointer;display:flex;font-size:.68rem;color:var(--muted);height:16px;line-height:16px;white-space:nowrap;overflow:hidden}
.today-sync{flex-shrink:0;white-space:pre}
.today-sum-r{min-width:0;overflow:hidden;text-overflow:ellipsis}
.today-note{display:flex;align-items:center;gap:4px;min-width:0;font-size:.72rem;color:var(--cream)}
.today-note-t{flex:1;min-width:0;line-height:1.25}
.today-note-x{flex-shrink:0;min-width:44px;min-height:44px;background:transparent;border:none;color:var(--muted);font-size:1.2rem;cursor:pointer}
.pend-mark{display:inline-flex;align-items:center;margin-left:.4rem;color:var(--muted);vertical-align:middle}
.cal-pend{color:var(--cta)}
.today-row{display:flex;align-items:center;gap:4px;min-width:0}
.today-sky{flex:1;min-width:0}
.today-chev{position:relative;flex-shrink:0;width:44px;height:44px;display:flex;align-items:center;justify-content:center;background:transparent;border:none;color:var(--muted);cursor:pointer;border-radius:8px}
.today-panel{position:absolute;left:0;right:0;bottom:100%;z-index:25;max-height:min(60vh,360px);overflow-y:auto;background:#1A0F2E;border-top:1px solid var(--border);padding:.6rem .75rem;display:flex;flex-direction:column;gap:.6rem}
.today-stats{display:flex;flex-wrap:wrap;gap:.6rem 0}
.today-stats .st-item{flex:1 1 33%;min-width:84px;border-right:none}
.today-sky .sky-row{margin:0;flex-wrap:nowrap}
.today-sky .sky-btn{border-color:transparent;padding:2px}
.today-sky .sky-btn.on{border-color:#FFC84A}

/* DOCK */
.dock{height:56px;flex-shrink:0;background:var(--s1);border-top:1px solid var(--border);display:flex;align-items:stretch;justify-content:space-around;padding:0 .25rem;z-index:20}
.dk{flex:1;min-width:0;font-family:'Outfit','Noto Sans Devanagari',sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:7px;cursor:pointer;padding:8px .25rem 0;border-radius:8px;transition:color .2s,background-color .2s;user-select:none;min-height:44px;background:transparent;border:none;color:var(--muted)}
.dk:hover{color:var(--muted-h);background:var(--s2)}
.dk.on{color:var(--cream)}
.dk .di{position:relative;display:flex;transition:transform .2s}
.dk.on .di::after{content:"";position:absolute;left:50%;bottom:-4px;width:4px;height:4px;margin-left:-2px;border-radius:50%;background:#FF6B8A}
.dk:hover .di{transform:translateY(-2px)}
.dk .dl{font-size:.58rem;font-weight:500;letter-spacing:.05em;text-transform:uppercase}
@media(max-width:340px){.dk .dl{font-size:.54rem;letter-spacing:.02em}.dk{padding:8px .15rem 0}}
.log-fab{position:absolute;right:14px;bottom:14px;z-index:20;display:flex;align-items:center;gap:.4rem;min-height:44px;padding:0 1.1rem 0 .9rem;border:none;border-radius:999px;background:#FF6B8A;color:#fff;font-family:'Outfit','Noto Sans Devanagari',sans-serif;font-size:.85rem;font-weight:600;cursor:pointer;user-select:none;transition:transform .2s}
.log-fab:hover{transform:scale(1.05)}
.log-fab:active{transform:scale(.96)}
.log-fab:focus-visible{outline:2px solid var(--cream);outline-offset:2px}
.log-fab svg{flex-shrink:0}

/* OVERLAY / DRAWER */
.cal-body{flex:1;overflow-y:auto;padding:1rem 1rem 1.5rem}
.cal-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}
@media(max-width:340px){.cal-body{padding-left:.25rem;padding-right:.25rem}.cal-grid{gap:1px}}
.cal-wd{text-align:center;font-size:.7rem;color:var(--muted);padding:.25rem 0}
.cal-day{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;min-width:0;border-radius:10px;border:1px solid transparent;background:transparent;color:var(--cream);font-size:.9rem;cursor:pointer;padding:2px 0}
.cal-day.out{opacity:.4}
.cal-day.period{background:rgba(255,107,138,.35);background:color-mix(in srgb,var(--cta) 35%,transparent)}
.cal-day.predicted{border:1px dashed var(--cta)}
.cal-day.today{box-shadow:0 0 0 2px var(--cta)}
.cal-day:disabled{opacity:.3;cursor:default}
.cal-marks{display:flex;gap:2px;font-size:.55rem;line-height:1;min-height:.6rem}
.cal-sw{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:middle;border:1px solid transparent}
.cal-sw.period{background:rgba(255,107,138,.35);background:color-mix(in srgb,var(--cta) 35%,transparent)}
.cal-sw.predicted{border:1px dashed var(--cta)}
.cal-retry,.cal-today-btn{background:var(--s2);border:1px solid var(--border);color:var(--cream);border-radius:10px;padding:0 1rem;cursor:pointer}
.cal-today-btn{width:100%}
.o-backdrop{position:fixed;inset:0;background:rgba(7,8,12,.8);backdrop-filter:blur(6px);z-index:40;animation:fadeIn .2s ease}
@keyframes fadeIn{from{opacity:0}to{opacity:1}}
.drawer{position:fixed;bottom:0;left:0;right:0;background:var(--s1);border-top:1px solid var(--border);border-radius:16px 16px 0 0;z-index:50;display:flex;flex-direction:column;box-shadow:0 -20px 60px rgba(0,0,0,.6);animation:drawIn .35s cubic-bezier(.4,0,.2,1);max-height:90vh}
@keyframes drawIn{from{transform:translateY(100%)}to{transform:translateY(0)}}
.drawer-top{z-index:60}
.o-backdrop-top{z-index:55}
.drawer-handle{width:36px;height:4px;border-radius:2px;background:rgba(255,255,255,.13);margin:10px auto 0;flex-shrink:0;cursor:pointer}
.drawer-head{display:flex;align-items:center;justify-content:space-between;padding:1rem 1.5rem .75rem;flex-shrink:0;border-bottom:1px solid var(--border)}
.drawer-title{font-family:'Cormorant Garamond','Noto Sans Devanagari',serif;font-size:1.4rem;font-weight:500;letter-spacing:.01em}
:lang(hi) body{line-height:1.7}
:lang(hi) .btn,:lang(hi) .chip,:lang(hi) .dk .dl{line-height:1.4}
:lang(hi) .auth-logo h1,:lang(hi) .auth-logo p,:lang(hi) .auth-tab,:lang(hi) .f label,:lang(hi) .tlogo,:lang(hi) .phase-pill,:lang(hi) .month-lbl,:lang(hi) .phase-sep-lbl,:lang(hi) .beacon-lbl,:lang(hi) .ph-card-title,:lang(hi) .ph-card-sub,:lang(hi) .st-val,:lang(hi) .st-lbl,:lang(hi) .dk .dl,:lang(hi) .drawer-title,:lang(hi) .ch-lbl,:lang(hi) .bname,:lang(hi) .tk-hd,:lang(hi) .ins-lbl,:lang(hi) .score-num .s,:lang(hi) .pred-lbl,:lang(hi) .badge,:lang(hi) .q-sec-title,:lang(hi) .intro-pill{letter-spacing:0}
:lang(hi) .st-item{min-width:0}
:lang(hi) .st-val,:lang(hi) .st-lbl{white-space:nowrap}
@media(max-width:340px){:lang(hi) .st-val:not(.st-val-phase){font-size:1.05rem}:lang(hi) .st-lbl{font-size:.5rem}}
.drawer-close{background:none;border:none;cursor:pointer;font-size:1.2rem;color:var(--muted);transition:color .2s;padding:.2rem;line-height:1;min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center}
.drawer-close:hover{color:var(--cream)}
.modal-close{background:none;border:none;color:var(--muted);cursor:pointer;font-size:1.2rem;line-height:1;min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center}
.new-chat-btn{background:none;border:1px solid var(--border);color:var(--muted);cursor:pointer;padding:.2rem .45rem;border-radius:4px;font-size:.72rem;transition:all .2s;min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center}
:focus-visible{outline:2px solid #E8A09A;outline-offset:2px}
:focus:not(:focus-visible){outline:none}
@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation-duration:.01ms !important;animation-iteration-count:1 !important;transition-duration:.01ms !important;scroll-behavior:auto !important}
.spinner{animation-duration:.6s !important;animation-iteration-count:infinite !important}}
.drawer-body{flex:1;overflow-y:auto;padding:1.25rem 1.5rem}

/* CHAT */
.chat-layout{display:flex;flex:1;overflow:hidden;position:relative}
.chat-hist-panel{width:195px;flex-shrink:0;border-right:1px solid var(--border);background:var(--s2);display:flex;flex-direction:column;overflow:hidden}
.ch-head{padding:.8rem 1rem;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between}
.ch-lbl{font-size:.6rem;color:var(--muted);text-transform:uppercase;letter-spacing:.1em;font-weight:500}
.ch-list{flex:1;overflow-y:auto;padding:.35rem 0}
.ch-item{padding:.48rem 1rem;cursor:pointer;transition:background .15s;font-size:.72rem;color:var(--muted-h);line-height:1.4}
.ch-item:hover{background:rgba(255,255,255,.04);color:var(--cream)}
.ch-item.on{background:rgba(196,84,74,.08);color:#E0A09A}
.ch-empty{padding:2rem 1rem;text-align:center;font-size:.72rem;color:var(--muted);line-height:1.7}
.chat-main{flex:1;display:flex;flex-direction:column;overflow:hidden}
.chat-msgs{flex:1;overflow-y:auto;padding:1.2rem;display:flex;flex-direction:column;gap:.8rem}
.bubble{max-width:78%;padding:.8rem 1rem;border-radius:10px;font-size:.82rem;line-height:1.65;animation:bubIn .3s cubic-bezier(.4,0,.2,1)}
@keyframes bubIn{from{opacity:0;transform:translateY(6px) scale(.99)}to{opacity:1;transform:none}}
.bubble.user{align-self:flex-end;background:rgba(196,84,74,.12);border:1px solid rgba(196,84,74,.2)}
.bubble.asst{align-self:flex-start;background:var(--s2);border:1px solid var(--border)}
.bname{font-size:.6rem;letter-spacing:.09em;text-transform:uppercase;color:var(--muted);margin-bottom:.32rem;font-weight:500}
.bubble.user .bname{color:rgba(196,84,74,.7)}
.chat-in{padding:.8rem 1.2rem;border-top:1px solid var(--border);background:var(--s2);display:flex;gap:.6rem;align-items:flex-end}
.chat-in textarea{flex:1;background:rgba(255,255,255,.04);border:1px solid var(--border);color:var(--cream);padding:.62rem .9rem;font-family:'Outfit','Noto Sans Devanagari',sans-serif;font-size:.82rem;resize:none;height:44px;min-height:44px;max-height:150px;outline:none;border-radius:var(--r);transition:border-color .2s,box-shadow .2s;line-height:1.5}
.f input:focus-visible,.f select:focus-visible,.f textarea:focus-visible,.chat-in textarea:focus-visible{outline:2px solid #E8A09A;outline-offset:2px}
.chat-in textarea:focus{border-color:rgba(255,107,138,0.4);box-shadow:0 0 3px rgba(255,107,138,0.15)}
.tdots{display:flex;gap:4px;align-items:center;padding:.32rem 0}
.tdots span{width:7px;height:7px;border-radius:50%;background:var(--muted);animation:td 1.4s ease-in-out infinite}
.tdots span:nth-child(2){animation-delay:.2s}
.tdots span:nth-child(3){animation-delay:.4s}
@keyframes td{0%,60%,100%{transform:translateY(0);opacity:.35}30%{transform:translateY(-7px);opacity:1}}

/* THINKING */
.tk-hd{display:flex;align-items:center;gap:.4rem;font-size:.6rem;text-transform:uppercase;letter-spacing:.1em;color:#FF6B8A;margin-bottom:.38rem}
.tk-pulse{width:6px;height:6px;border-radius:50%;background:#FF6B8A;animation:pulse 1.2s ease-in-out infinite}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.3}}
.tk-lines{border-left:1px solid rgba(255,107,138,0.2);padding-left:.7rem;max-height:100px;overflow:hidden;mask-image:linear-gradient(to bottom,black 60%,transparent);-webkit-mask-image:linear-gradient(to bottom,black 60%,transparent)}
.tk-line{font-size:.67rem;color:var(--muted);line-height:1.5;opacity:0;animation:tl 1s ease forwards;font-family:'Fira Code','Noto Sans Devanagari',monospace}
@keyframes tl{0%{opacity:0;transform:translateX(-4px)}15%{opacity:.5;transform:none}75%{opacity:.5}100%{opacity:0;transform:translateX(2px)}}
.tk-toggle{display:inline-flex;align-items:center;gap:.35rem;font-size:.6rem;color:var(--muted);cursor:pointer;padding:.2rem .55rem;background:rgba(255,107,138,0.08);border:1px solid rgba(255,107,138,0.15);border-radius:100px;margin-bottom:.45rem;transition:all .2s}
.tk-toggle:hover{color:#64DCB4;border-color:rgba(100,220,180,0.25)}
.tk-exp{border-left:1px solid rgba(100,220,180,0.14);padding-left:.7rem;margin-bottom:.45rem;font-size:.67rem;color:var(--muted);line-height:1.6;max-height:180px;overflow-y:auto;font-family:'Fira Code','Noto Sans Devanagari',monospace;animation:feedIn .3s ease}

/* ANALYSIS */
.ins-quote{font-size:.85rem;line-height:1.75;color:var(--cream);padding:1rem 1.1rem;background:rgba(255,107,138,0.08);border-left:3px solid #FF6B8A;border-radius:0 8px 8px 0;margin-bottom:1.2rem}
.ins-lbl{font-size:.62rem;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin-bottom:.55rem;font-weight:500}
.ins-row{display:flex;gap:.55rem;margin-bottom:.45rem;font-size:.8rem;line-height:1.65}
.score-ring{flex-shrink:0;position:relative;width:108px;height:108px}
.score-ring svg{transform:rotate(-90deg)}
.score-num{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center}
.score-num .n{font-family:'Cormorant Garamond','Noto Sans Devanagari',serif;font-size:1.85rem;color:#E8A09A;line-height:1}
.score-num .s{font-size:.55rem;color:var(--muted);letter-spacing:.1em}
.sbar{margin-bottom:.8rem}
.sbar-lbl{display:flex;justify-content:space-between;font-size:.7rem;color:var(--muted);margin-bottom:.3rem}
.sbar-track{height:3px;background:rgba(255,255,255,.05);border-radius:2px;overflow:hidden}
.sbar-fill{height:3px;background:linear-gradient(90deg,#C4544A,#E8A09A);transition:width 1.2s cubic-bezier(.4,0,.2,1);border-radius:2px}
.pred-tile{padding:.75rem 1rem;background:rgba(255,255,255,.03);border:1px solid var(--border);flex:1;min-width:120px;border-radius:var(--r)}
.pred-lbl{font-size:.6rem;text-transform:uppercase;letter-spacing:.1em;color:var(--muted);margin-bottom:.3rem;font-weight:500}
.pred-val{font-family:'Outfit','Noto Sans Devanagari',sans-serif;font-variant-numeric:lining-nums;font-size:1rem;color:#E8A09A}

/* MODAL */
.modal-ov{position:fixed;inset:0;background:rgba(7,8,12,.85);backdrop-filter:blur(6px);z-index:60;display:flex;align-items:center;justify-content:center;animation:fadeIn .2s ease}
.modal{background:var(--s1);border:1px solid var(--border);width:100%;max-width:450px;max-height:88vh;overflow-y:auto;padding:2rem;border-radius:12px;box-shadow:0 24px 80px rgba(0,0,0,.6);animation:cardIn .3s cubic-bezier(.4,0,.2,1)}
.modal-title{font-family:'Cormorant Garamond','Noto Sans Devanagari',serif;font-size:1.35rem;color:#E8A09A;margin-bottom:1.4rem}
.modal-foot{display:flex;gap:.65rem;justify-content:flex-end;margin-top:1.4rem;position:sticky;bottom:-2rem;margin-left:-2rem;margin-right:-2rem;margin-bottom:-2rem;padding:1rem 2rem;background:var(--s1);border-top:1px solid var(--border)}
.modal[role=dialog]:focus{outline:none}
.pay{display:flex;flex-direction:column;gap:.8rem;min-width:0;overflow-wrap:anywhere}
.pay-lead{font-size:.85rem;line-height:1.6;margin:0}
.pay-stack{display:flex;flex-direction:column;gap:.65rem;min-width:0}
.pay-plans{display:flex;flex-direction:column;gap:.5rem;min-width:0}
.pay-plan{display:flex;flex-direction:column;align-items:flex-start;gap:.2rem;min-height:44px;padding:.65rem .9rem;text-align:left;background:transparent;border:1px solid var(--border);border-radius:var(--r);color:var(--cream);font-family:inherit;font-size:.85rem;cursor:pointer;min-width:0;max-width:100%;overflow-wrap:anywhere}
.pay-plan.on{border-color:#FF6B8A;background:var(--s2)}
.pay-plan:disabled{opacity:.6;cursor:not-allowed}
.pay-price{font-weight:600}
.pay-trial{font-size:.75rem;color:#E8A09A}
.pay-note{font-size:.78rem;line-height:1.55;color:var(--muted);margin:0}
.pay-notice{display:flex;flex-direction:column;gap:.35rem}
.pay-btn{min-height:44px;white-space:normal;text-align:center;max-width:100%}
.pay-actions{display:flex;flex-wrap:wrap;gap:.5rem}
.pay-legal{display:flex;flex-wrap:wrap;gap:.4rem 1rem;font-size:.75rem}
.pay-legal a{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;padding:0 .5rem}
.plan-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.6rem;min-width:0}
.plan-row-text{display:flex;flex-direction:column;gap:.2rem;min-width:0;flex:1 1 10rem;overflow-wrap:anywhere}
.plan-row-status{font-size:.8rem;color:var(--cream)}
.plan-row-actions{display:flex;flex-wrap:wrap;gap:.5rem}

/* CHIPS */
.chips{display:flex;flex-wrap:wrap;gap:.4rem}
.chip{min-height:40px;padding:.22rem .8rem;font-size:.7rem;cursor:pointer;border:1px solid var(--border);background:transparent;color:var(--muted);font-family:'Outfit','Noto Sans Devanagari',sans-serif;transition:all .15s;border-radius:100px;user-select:none}
.chip.on{border-color:#C4544A;color:#C4544A;background:rgba(196,84,74,.1)}
.chip:hover:not(.on){border-color:var(--border-h);color:var(--cream)}

/* MISC */
.divider{height:1px;background:var(--border);margin:1.1rem 0}
.badge{display:inline-block;padding:.15rem .55rem;font-size:.62rem;letter-spacing:.06em;text-transform:uppercase;border-radius:100px;font-weight:500}
.b-r{background:rgba(196,84,74,.12);color:#C4544A;border:1px solid rgba(196,84,74,.25)}
.b-g{background:rgba(74,158,110,.1);color:#4A9E6E;border:1px solid rgba(74,158,110,.2)}
.b-m{background:rgba(255,255,255,.05);color:var(--muted);border:1px solid rgba(255,255,255,.08)}
.empty{text-align:center;padding:3rem 2rem}
.empty .ei{font-size:1.8rem;opacity:.35;margin-bottom:.75rem}
.empty p{font-size:.8rem;color:var(--muted);line-height:1.7}
.q-sec-title{font-family:'Cormorant Garamond','Noto Sans Devanagari',serif;font-size:1rem;color:#E8A09A;margin-bottom:.9rem;letter-spacing:.01em}
.q-sec{background:rgba(255,255,255,.025);border:1px solid var(--border);border-radius:var(--r);padding:1.1rem;margin-bottom:.7rem}

/* ONBOARDING */
.intro-pill{display:inline-flex;align-items:center;gap:.4rem;padding:.18rem .7rem;border-radius:999px;font-size:.62rem;letter-spacing:.08em;text-transform:uppercase;color:#7ECECE;border:1px solid rgba(126,206,206,.4);background:rgba(126,206,206,.05);margin-bottom:.7rem}
.intro-dots{display:flex;gap:.35rem;margin-top:1rem}
.intro-dot{width:6px;height:6px;border-radius:50%;background:rgba(255,255,255,.15);transition:all .2s}
.intro-dot.on{width:14px;background:#C4544A}
.intro-kbd{display:inline-flex;align-items:center;justify-content:center;padding:.12rem .45rem;border-radius:4px;border:1px solid rgba(255,255,255,.12);font-size:.68rem;font-family:'Fira Code','Noto Sans Devanagari',monospace;background:rgba(0,0,0,.35);margin-left:.3rem}

/* CHAT AVATAR (LUNA) */
.chat-head-left{display:flex;align-items:center;gap:.65rem}
.ca-orbit{width:40px;height:40px;border-radius:50%;position:relative;perspective:400px}
.ca-bubble{position:absolute;inset:0;border-radius:50%;background:radial-gradient(circle at 30% 20%,#FFEAE3,#E28B78 40%,#5B3550 85%);display:flex;align-items:center;justify-content:center;box-shadow:0 8px 26px rgba(0,0,0,.55);transform-origin:center bottom;transition:transform .4s,box-shadow .4s}
.ca-face{position:relative;width:70%;height:70%;border-radius:50%;background:radial-gradient(circle at 30% 20%,#FCE6DA,#F2C2A4 55%,#BA7F60 100%);overflow:hidden;display:flex;align-items:center;justify-content:center}
.ca-hair{position:absolute;inset:-6px 0 35%;background:radial-gradient(circle at 20% 0,#2B102A,#6B3A71);border-radius:60% 60% 40% 40%}
.ca-eye{position:absolute;width:6px;height:6px;border-radius:50%;background:#1b0e1a;top:52%;box-shadow:0 0 0 1px rgba(255,255,255,.1)}
.ca-eye.left{left:38%}
.ca-eye.right{right:38%}
.ca-mouth{position:absolute;width:12px;height:6px;border-radius:0 0 12px 12px;border-bottom:2px solid rgba(82,34,40,.9);bottom:32%}
.ca-shoulders{position:absolute;bottom:-4px;left:8px;right:8px;height:16px;border-radius:14px 14px 6px 6px;background:linear-gradient(135deg,#C4544A,#7C66C0)}
.ca-orbit.on .ca-bubble{animation:talkTilt 1.6s ease-in-out infinite}
.ca-orbit.on .ca-mouth{animation:talkMouth 1s ease-in-out infinite}
.ca-orbit.on .ca-eye.left{animation:blink 5s ease-in-out infinite}
.ca-orbit.on .ca-eye.right{animation:blink 5s ease-in-out infinite .12s}
@keyframes talkTilt{0%,100%{transform:rotate3d(0,0,0,0deg) translateY(0)}30%{transform:rotate3d(0,1,0,5deg) translateY(-1px)}60%{transform:rotate3d(0,-1,0,4deg) translateY(-.5px)}}
@keyframes talkMouth{0%,100%{transform:scaleX(1)}40%{transform:scaleX(1.18)}70%{transform:scaleX(.85)}}
@keyframes blink{0%,88%,92%,100%{transform:scaleY(1)}90%{transform:scaleY(.15)}}

.chat-hist-toggle,.chat-hist-back{display:none;min-height:44px;min-width:44px;padding:0 .8rem;background:none;border:1px solid var(--border);color:var(--muted);border-radius:var(--r);cursor:pointer;font-size:.75rem;font-family:inherit}
.chat-disclaimer{padding:.35rem 1.2rem .6rem;font-size:.68rem;color:var(--muted);background:var(--s2);line-height:1.4}
.chat-mode{display:flex;gap:.4rem;padding:.55rem 1.2rem 0;background:var(--s2);border-top:1px solid var(--border)}
.chat-mode + .chat-in{border-top:none}
.chat-mode-btn{min-height:44px;padding:0 .9rem;border-radius:999px;border:1px solid var(--border);background:transparent;color:var(--muted);font-family:'Outfit','Noto Sans Devanagari',sans-serif;font-size:.74rem;cursor:pointer;transition:border-color .2s,color .2s,background .2s}
.chat-mode-btn.on{border-color:#7ECECE;color:#7ECECE;background:rgba(126,206,206,.12)}
.chat-mode-btn:focus-visible{outline:2px solid #E8A09A;outline-offset:2px}
.support-card{margin-top:.75rem;padding:.85rem .95rem;border:1px solid rgba(126,206,206,.35);border-radius:10px;background:rgba(126,206,206,.08)}
.support-title{font-size:.86rem;font-weight:600;color:var(--cream);margin-bottom:.3rem}
.support-body{font-size:.78rem;color:var(--cream);line-height:1.55;margin:0 0 .7rem}
.support-actions{display:flex;flex-wrap:wrap;gap:.5rem}
.support-actions a.btn{text-decoration:none}
.report-row{margin-top:.35rem}
.report-link{background:none;border:none;padding:0;min-height:44px;color:var(--muted);font-family:'Outfit','Noto Sans Devanagari',sans-serif;font-size:.68rem;text-decoration:underline;cursor:pointer}
.report-link:hover{color:var(--cream)}
.report-link:focus-visible{outline:2px solid #E8A09A;outline-offset:2px}
.report-done{display:inline-block;padding:.6rem 0;font-size:.68rem;color:var(--muted)}
.report-reasons{border:none;padding:0;margin:0 0 1rem;display:flex;flex-direction:column}
.report-reasons legend{font-size:.82rem;color:var(--cream);margin-bottom:.4rem;padding:0}
.report-reason{display:flex;align-items:center;gap:.6rem;min-height:44px;font-size:.8rem;color:var(--cream);cursor:pointer}
.report-note{font-size:.7rem;color:var(--muted);line-height:1.5;margin:.6rem 0 0}
@media(max-width:640px){.chat-hist-toggle,.chat-hist-back{display:inline-flex;align-items:center;justify-content:center}.chat-hist-panel{display:none}.chat-hist-panel.open{display:flex;position:absolute;inset:0;width:100%;z-index:5;border-right:none}.ch-item{min-height:44px;display:flex;align-items:center}.f-row{grid-template-columns:1fr}}
@media(max-width:400px){.chat-ai-label{display:none}}
`;

function injectStyles() {
  if (document.getElementById("luna-v3")) return;
  const s = document.createElement("style"); s.id = "luna-v3"; s.textContent = STYLES;
  document.head.appendChild(s);
}

// ─── HELPERS ──────────────────────────────────────────────────────────────────
function Spinner() { return <span className="spinner" />; }
function LoadingC({ text }) { return <div className="loading-c"><Spinner /><span>{text}</span></div>; }
function Err({ msg }) { if (!msg) return null; return <div className="err">⚠ {msg}</div>; }

// ─── ONBOARDING OVERLAY ─────────────────────────────────────────────────────────
function Onboarding({ onClose, email }) {
  useLanguage();
  const [step, setStep] = useState(0);
  const steps = [
    {
      title: t("Set up your health profile"),
      // i18n-note: "Profile → Health Profile" must match the Hindi names of the Profile screen and its Health Profile section (translated in a later task)
      body: t("Optional: add your health profile from the banner or Profile → Health Profile so insights can feel more personal. It’s context, not a diagnosis."),
      badge: t("Health Profile"),
    },
    {
      title: t("Your cycle journey map"),
      body: t("Scroll sideways to explore past and predicted cycles. Hover over coloured bands to see which phase you're in and what it means for energy, mood and focus."),
      badge: t("Journey Canvas"),
    },
    {
      title: t("Logging periods & symptoms"),
      body: t("Tap Log period on the map to log a new period. Add flow, pain and symptoms – Luna uses this to understand your pattern over time."),
      badge: t("Log Periods"),
    },
    {
      title: t("AI health insights"),
      body: t("In Insights, Luna analyses your last cycles to explain regularity, predicted dates and key patterns, with clear recommendations in everyday language."),
      badge: t("AI Analysis"),
    },
    {
      title: t("Chat with Luna"),
      // i18n-note: "never diagnose" is translated literally on purpose (health disclaimer); keep it unsoftened
      body: t("Use Chat for questions about cramps, cycle changes or patterns you’re worried about. Luna will reference your data when available, but never diagnose."),
      badge: t("Chat"),
    },
  ];

  const active = steps[step];

  function finish() {
    try {
      const key = email ? `luna_onboarding_done_${email}` : "luna_onboarding_done";
      window.localStorage.setItem(key, "1");
    } catch {}
    onClose();
  }

  return (
    <div className="modal-ov" style={{ zIndex: 70 }} onClick={e => e.target === e.currentTarget && finish()}>
      <div className="modal" style={{ maxWidth: 520, animationDuration: ".35s" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: ".5rem", marginBottom: "1.2rem" }}>
          <div style={{ flex: "1 1 200px", minWidth: 0 }}>
            <div className="intro-pill"><span style={{ fontSize: "0.8rem" }}>◐</span>
              {t("Welcome tour")}
            </div>
            <div className="modal-title" style={{ marginBottom: 0 }}>{t("Meet your Luna journey")}</div>
          </div>
          <button type="button" className="btn btn-g btn-sm" onClick={finish}>{t("Skip")}</button>
        </div>
        <div style={{ fontSize: ".86rem", color: "var(--muted)", marginBottom: "1.1rem" }}>
          {active.badge && <span className="badge b-m" style={{ marginBottom: ".5rem", display: "inline-flex" }}>{active.badge}</span>}
          <h3 style={{ fontFamily: "'Cormorant Garamond','Noto Sans Devanagari',serif", fontSize: "1.2rem", color: "var(--cream)", margin: ".25rem 0 .55rem" }}>{active.title}</h3>
          <p style={{ lineHeight: 1.75 }}>{active.body}</p>
        </div>
        <div style={{ fontSize: ".74rem", color: "var(--muted)", marginBottom: ".8rem" }}>
          {t("Use your mouse wheel or trackpad to pan across the map. On touch devices, drag sideways with one finger.")}
          <span className="intro-kbd">{t("drag")}</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "1.1rem" }}>
          <div className="intro-dots">
            {steps.map((_, i) => (
              <div key={i} className={`intro-dot ${i === step ? "on" : ""}`} />
            ))}
          </div>
          <div style={{ display: "flex", gap: ".6rem" }}>
            {step > 0 && (
              <button className="btn btn-g btn-sm" type="button" onClick={() => setStep(s => Math.max(0, s - 1))}>
                {t("Back")}
              </button>
            )}
            <button
              className="btn btn-p btn-sm"
              type="button"
              onClick={() => {
                if (step < steps.length - 1) setStep(s => s + 1);
                else finish();
              }}
            >
              {step < steps.length - 1 ? t("Next") : t("Done")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── THINKING MESSAGE ─────────────────────────────────────────────────────────
function parseThink(content) {
  const m = content.match(/<think>([\s\S]*?)<\/think>/);
  if (!m) return { think: null, response: content.trim() };
  return { think: m[1].trim(), response: content.replace(/<think>[\s\S]*?<\/think>/, "").trim() };
}

function ThinkMsg({ content }) {
  useLanguage();
  const { think, response } = parseThink(content);
  const [phase, setPhase] = useState(think ? "anim" : "done");
  const [expanded, setExpanded] = useState(false);
  const lines = think ? think.split("\n").filter(l => l.trim()) : [];
  useEffect(() => {
    if (phase === "anim") { const timer = setTimeout(() => setPhase("done"), (lines.length * 0.15 + 1.3) * 1000); return () => clearTimeout(timer); }
  }, [phase]);
  if (!think) return <div data-i18n-ignore style={{ whiteSpace: "pre-wrap" }}>{response}</div>;
  return (
    <div>
      {phase === "anim" && <div><div className="tk-hd"><span className="tk-pulse" />{/* i18n-note: "सोच रही हूँ" is Luna's own feminine voice */}{t("Thinking…")}</div><div className="tk-lines" data-i18n-ignore>{lines.map((l, i) => <div key={i} className="tk-line" style={{ animationDelay: `${i * .15}s` }}>{l}</div>)}</div></div>}
      {phase === "done" && think && <>
        <div className="tk-toggle" onClick={() => setExpanded(e => !e)}><span style={{ color: "#7ECECE" }}>{expanded ? "▾" : "▸"}</span>{t("Thought process")}</div>
        {expanded && <div className="tk-exp" data-i18n-ignore>{lines.map((l, i) => <div key={i}>{l}</div>)}</div>}
      </>}
      {phase === "done" && <div data-i18n-ignore style={{ whiteSpace: "pre-wrap", animation: "feedIn .4s ease both" }}>{response}</div>}
    </div>
  );
}

// ─── AUTH ─────────────────────────────────────────────────────────────────────
function AuthScreen({ onLogin, initialMode = "login" }) {
  useLanguage();
  const [tab, setTab] = useState(initialMode); 
  const [email, setEmail] = useState(""); 
  const [pass, setPass] = useState("");
  const [loading, setLoading] = useState(false); 
  const [err, setErr] = useState("");
  const [message, setMessage] = useState("");
  const [showPasswordReset, setShowPasswordReset] = useState(false);
  const [showResendVerification, setShowResendVerification] = useState(false);
  const [adult, setAdult] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const needsConsent = tab === "register" && !(adult && accepted);
  const registerBlocked = needsConsent || (tab === "register" && !email.trim());
  
  async function submit(e) {
    e.preventDefault(); setErr(""); setMessage(""); setLoading(true);
    try {
      const d = tab === "login"
        ? await API.auth.login({ email, password: pass })
        : await API.auth.register({ email, accepted_privacy_policy: accepted, confirmed_18_plus: adult });
      
      if (!d.access_token) {
        if (tab === "login") { setErr(t("Something went wrong. Please try again.")); return; }
        // Register: no tokens issued (e.g. email verification required)
        setMessage(t("Check your email. Open the link we sent to choose your password and finish signing up."));
        return;
      }
      
      onLogin(d.access_token, d.refresh_token, email);
    } catch (e) { 
      setErr(e.message); 
    } finally { setLoading(false); }
  }
  
  async function handleGoogleSignIn() {
    setLoading(true);
    if (isNative()) {
      try {
        const idToken = await signInWithGoogleNative();
        const res = await API.auth.googleIdToken(idToken, { accepted, adult });
        onLogin(res.access_token, res.refresh_token, res.user.email);
      } catch (e) {
        if (e && e.message !== "Google sign-in was cancelled") {
          setErr(e.code === "consent_required" || e.name === "ApiError" ? e.message : t("Failed to sign in with Google"));
        }
        setLoading(false);
      }
      return;
    }
    try {
      saveGoogleConsent({ accepted, adult });
      const response = await API.auth.getGoogleAuthUrl();
      window.location.href = buildGoogleRedirect(response.auth_url, newGoogleState());
    } catch (e) {
      setErr(t("Failed to initiate Google Sign-In"));
      setLoading(false);
    }
  }
  
  async function handleResendVerification(e) {
    e.preventDefault();
    setLoading(true);
    try {
      await API.verify.resend(email);
      setMessage(t("Verification email sent! Please check your inbox."));
      setShowResendVerification(false);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }
  
  async function handlePasswordReset(e) {
    e.preventDefault();
    setLoading(true);
    try {
      const response = await API.auth.requestPasswordReset({ email });
      setMessage(translateServer(response.message));
      setShowPasswordReset(false);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }
  
  const resendLabel = t("Resend Verification Email");
  const resetLabel = t("Send Reset Link");
  const submitLabel = tab === "login" ? t("Log in") : t("Create Account");

  if (showResendVerification) {
    return (
      <div className="auth-wrap">
        <div className="auth-orb auth-orb-a" /><div className="auth-orb auth-orb-b" />
        <div className="auth-card">
          <div style={{ marginBottom: "1rem" }}><LanguageSwitcher /></div>
          <div className="auth-logo"><span className="auth-moon">◐</span><h1>Luna Health</h1><p>{t("Resend Verification")}</p></div>
          <form onSubmit={handleResendVerification}>
            <div className="f"><label>{t("Email")}</label><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="your@gmail.com" required autoFocus /></div>
            <Err msg={err} />
            {message && <div style={{ color: "#5FA87A", fontSize: ".8rem", marginBottom: "1rem", textAlign: "center" }}>{message}</div>}
            <button className="btn btn-p btn-full" style={{ marginTop: "1.1rem" }} type="submit" disabled={loading}>
              {loading ? <><Spinner /> {t("Sending…")}</> : resendLabel}
            </button>
            <button 
              type="button" 
              className="btn btn-sm" 
              style={{ marginTop: "0.5rem", background: "transparent", border: "1px solid var(--border)" }}
              onClick={() => setShowResendVerification(false)}
            >
              {t("Back to Login")}
            </button>
          </form>
        </div>
      </div>
    );
  }
  
  if (showPasswordReset) {
    return (
      <div className="auth-wrap">
        <div className="auth-orb auth-orb-a" /><div className="auth-orb auth-orb-b" />
        <div className="auth-card">
          <div style={{ marginBottom: "1rem" }}><LanguageSwitcher /></div>
          <div className="auth-logo"><span className="auth-moon">◐</span><h1>Luna Health</h1><p>{t("Reset Password")}</p></div>
          <form onSubmit={handlePasswordReset}>
            <div className="f"><label>{t("Email")}</label><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="your@gmail.com" required autoFocus /></div>
            <Err msg={err} />
            {message && <div style={{ color: "#5FA87A", fontSize: ".8rem", marginBottom: "1rem", textAlign: "center" }}>{message}</div>}
            <button className="btn btn-p btn-full" style={{ marginTop: "1.1rem" }} type="submit" disabled={loading}>
              {loading ? <><Spinner /> {t("Sending…")}</> : resetLabel}
            </button>
            <button 
              type="button" 
              className="btn btn-sm" 
              style={{ marginTop: "0.5rem", background: "transparent", border: "1px solid var(--border)" }}
              onClick={() => setShowPasswordReset(false)}
            >
              {t("Back to Login")}
            </button>
          </form>
        </div>
      </div>
    );
  }
  
  return (
    <div className="auth-wrap">
      <div className="auth-orb auth-orb-a" /><div className="auth-orb auth-orb-b" />
      <div className="auth-card">
        <div style={{ marginBottom: "1rem" }}><LanguageSwitcher /></div>
        <div className="auth-logo"><span className="auth-moon">◐</span><h1>Luna Health</h1><p>{t("Your Cycle, Your Journey")}</p></div>
        <div className="auth-tabs">
          <button className={`auth-tab ${tab === "login" ? "on" : ""}`} onClick={() => { setTab("login"); setErr(""); setMessage(""); }}>{t("Sign In")}</button>
          <button className={`auth-tab ${tab === "register" ? "on" : ""}`} onClick={() => { setTab("register"); setErr(""); setMessage(""); }}>{t("Register")}</button>
        </div>
        <form onSubmit={submit}>
          <div className="f"><label>{t("Email")}</label><input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="your@gmail.com" required autoFocus /></div>
          {tab === "login" && <div className="f"><label>{t("Password")}</label>
            <div className="pw-wrap">
              <input type={showPassword ? "text" : "password"} autoComplete="current-password" value={pass} onChange={e => setPass(e.target.value)} placeholder="•••••••" required />
              <button type="button" className="pw-toggle" aria-label={showPassword ? t("Hide password") : t("Show password")} onClick={() => setShowPassword(v => !v)}>{showPassword ? "🙈" : "👁"}</button>
            </div>
          </div>}
          {tab === "register" && <ConsentCheckboxes adult={adult} accepted={accepted} onAdultChange={setAdult} onAcceptedChange={setAccepted} />}
          <Err msg={err} />
          {message && <div style={{ color: "#5FA87A", fontSize: ".8rem", marginBottom: "1rem", textAlign: "center" }}>{message}</div>}
          <button className="btn btn-p btn-full" style={{ marginTop: "1.1rem" }} type="submit" disabled={loading || registerBlocked}>
            {loading ? <><Spinner /> {t("Processing…")}</> : submitLabel}
          </button>
        </form>
        
        {/* Google Sign-In */}
        <div style={{ margin: "1.5rem 0", textAlign: "center" }}>
          <div style={{ fontSize: ".7rem", color: "var(--muted)", marginBottom: "1rem", position: "relative" }}>
            <span style={{ background: "var(--s1)", padding: "0 1rem" }}>{t("OR")}</span>
          </div>
          <button 
            className="btn btn-full" 
            onClick={handleGoogleSignIn}
            disabled={loading || needsConsent}
            style={{ 
              background: "#4285F4", 
              border: "1px solid #4285F4",
              color: "white",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "0.5rem"
            }}
          >
            <span style={{ fontSize: "1.2rem" }}>G</span>
            {t("Continue with Google")}
          </button>
        </div>
        
        {/* Password Reset Link */}
        {tab === "login" && (
          <div style={{ textAlign: "center", marginTop: "1rem" }}>
            <button 
              type="button" 
              className="btn btn-sm" 
              style={{ background: "transparent", border: "none", color: "var(--muted)", fontSize: ".75rem" }}
              onClick={() => setShowPasswordReset(true)}
            >
              {t("Forgot password?")}
            </button>
            <span style={{ margin: "0 0.5rem", color: "var(--muted)" }}>•</span>
            <button 
              type="button" 
              className="btn btn-sm" 
              style={{ background: "transparent", border: "none", color: "var(--muted)", fontSize: ".75rem" }}
              onClick={() => setShowResendVerification(true)}
            >
              {t("Resend verification")}
            </button>
          </div>
        )}
        
        <p style={{ fontSize: ".65rem", color: "var(--muted)", textAlign: "center", marginTop: "1rem" }}>
          {tab === "register" && <>{t("Only Gmail addresses are supported for registration.")}<br /></>}
          {t("Luna Health is for people aged 18 and over.")}
        </p>
      </div>
    </div>
  );
}

// ─── JOURNEY MAP ─────────────────────────────────────────────────────────────
const DAY_W = 34, BACK = 90, FWD = 60, TOTAL = BACK + FWD;

const LUNA_SIZE = 56;

function JourneyMap({ periods, avgCycle, selectedInfo, onSelectMarker, onDismiss, token, onPeriodDeleted, onLogPeriod, logs = {}, logsReady = false, onOpenDay = () => {}, justLogged = false, playfulMode = "normal" }) {
  useLanguage();
  const scrollRef = useRef(null);
  const lunaRef = useRef(null);
  const [tipOpen, setTipOpen] = useState(false);
  const [hoveredPhase, setHoveredPhase] = useState(null);
  const [phaseCardX, setPhaseCardX] = useState(0);
  const dragging = useRef(false);
  const dragOrigin = useRef({ x: 0, sl: 0 });

  const todayStr = localDateString();
  const timeline = useMemo(() => buildTimeline(periods, avgCycle), [periods, avgCycle, todayStr]); // eslint-disable-line react-hooks/exhaustive-deps
  const canvasW = TOTAL * DAY_W;
  const todayX = BACK * DAY_W;

  useEffect(() => {
    if (scrollRef.current) {
      const offset = todayX - scrollRef.current.clientWidth / 2 + DAY_W / 2;
      scrollRef.current.scrollLeft = Math.max(0, offset);
    }
  }, []);

  useEffect(() => {
    if (!tipOpen) return undefined;
    const onKey = e => { if (e.key === "Escape") setTipOpen(false); };
    const onDown = e => { if (lunaRef.current && !lunaRef.current.contains(e.target)) setTipOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); };
  }, [tipOpen]);

  const dragMoved = useRef(false);
  const suppressClick = useRef(false);
  function onMD(e) { dragging.current = true; dragMoved.current = false; dragOrigin.current = { x: e.pageX, sl: scrollRef.current.scrollLeft }; }
  function onMM(e) {
    if (!dragging.current) return;
    if (Math.abs(e.pageX - dragOrigin.current.x) > 5) dragMoved.current = true;
    scrollRef.current.scrollLeft = dragOrigin.current.sl - (e.pageX - dragOrigin.current.x);
  }
  // A drag-to-scroll must not count as a tap on the fog: the click that follows mouseup is ignored.
  function onMU() {
    if (dragging.current && dragMoved.current) { suppressClick.current = true; setTimeout(() => { suppressClick.current = false; }, 0); }
    dragging.current = false;
  }

  // Phase transitions
  const phaseTrans = [];
  let lastPh = null;
  timeline.forEach((d, i) => { if (d.phase !== lastPh) { phaseTrans.push({ i, phase: d.phase, x: i * DAY_W }); lastPh = d.phase; } });

  // Predicted zones
  const predZones = [];
  let inPred = false, predStart = 0;
  timeline.forEach((d, i) => {
    const isMens = d.isFuture && d.phase === "menstrual";
    if (isMens && !inPred) { inPred = true; predStart = i * DAY_W; }
    if (!isMens && inPred) { predZones.push({ x: predStart, w: i * DAY_W - predStart }); inPred = false; }
  });
  if (inPred) predZones.push({ x: predStart, w: canvasW - predStart });

  // Month labels
  const monthLabels = [];
  let lastM = null;
  timeline.forEach((d, i) => { const m = d.date.getMonth(); if (m !== lastM) { monthLabels.push({ x: i * DAY_W, label: d.date.toLocaleDateString(dateLocale(), { month: "short" }) }); lastM = m; } });

  const todayDay = timeline.find(d => d.isToday);
  const todayPh = PHASES[todayDay?.phase || "unknown"] || PHASES.unknown;
  const phText = key => phaseText(PHASES[key] ? key : "unknown");

  const animated = playfulMode === "normal";
  const dates = useMemo(() => timeline.map(d => localDateString(d.date)), [timeline]);
  const fogList = useMemo(() => (logsReady
    ? fogRuns({ dates, today: todayStr, first: firstLoggedDate(periods, logs), covered: coveredDates(periods, logs, todayStr) })
    : []), [logsReady, periods, logs, timeline, dates, todayStr]); // eslint-disable-line react-hooks/exhaustive-deps
  const todayKey = todayDay?.phase || "unknown";
  const mood = companionMood({ phase: todayKey, hour: new Date().getHours(), justLogged });

  return (
    <div className="j-canvas" onClick={onDismiss}>
      {periods.length === 0 && onLogPeriod && (
        <div className="j-empty">
          <p>{t("Your journey starts with your first period.")}</p>
          <button type="button" className="btn btn-p" onClick={e => { e.stopPropagation(); onLogPeriod(); }}>{t("Log a period")}</button>
        </div>
      )}
      {onLogPeriod && periods.length > 0 && (
        <button type="button" className="log-fab" onClick={e => { e.stopPropagation(); onLogPeriod(); }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14" /></svg>
          {t("Log period")}
        </button>
      )}
      <div ref={scrollRef} className="j-scroll" onMouseDown={onMD} onMouseMove={onMM} onMouseUp={onMU} onMouseLeave={onMU}>
        <div className="j-inner" style={{ width: canvasW }}>

          {/* Month row */}
          <div className="month-row" style={{ width: canvasW }}>
            {monthLabels.map((ml, i) => <div key={i} className="month-lbl" style={{ left: ml.x + 5 }}>{ml.label}</div>)}
          </div>

          {/* Terrain */}
          <div className="terrain" style={{ width: canvasW }}>

            {/* Phase backgrounds */}
            {phaseTrans.map((pt, i) => {
              const nextX = phaseTrans[i + 1]?.x ?? canvasW;
              const ph = PHASES[pt.phase] || PHASES.unknown;
              return (
                <div key={i} className="phase-bg"
                  style={{ left: pt.x, width: nextX - pt.x, background: ph.bg }}
                  onMouseEnter={e => { if (!dragging.current) { const r = scrollRef.current.getBoundingClientRect(); setHoveredPhase(pt.phase); setPhaseCardX(e.clientX - r.left + scrollRef.current.scrollLeft); } }}
                  onMouseLeave={() => setHoveredPhase(null)}
                />
              );
            })}

            {/* Predicted stripes */}
            {predZones.map((z, i) => <div key={i} className="pred-stripe" style={{ left: z.x, width: z.w }} />)}

            {/* Phase separators + labels */}
            {phaseTrans.map((pt, i) => {
              if (i === 0) return null;
              const ph = PHASES[pt.phase] || PHASES.unknown;
              return (
                <div key={i}>
                  <div className="phase-sep" style={{ left: pt.x }} />
                  <div className="phase-sep-lbl" style={{ left: pt.x + 5, color: ph.color, background: ph.muted, borderLeft: `2px solid ${ph.color}` }}>
                    {ph.icon} {phText(pt.phase).name}
                  </div>
                </div>
              );
            })}

            {/* Week separators */}
            {timeline.map((d, i) => i % 7 === 0 && i > 0 ? <div key={i} className="week-sep" style={{ left: i * DAY_W }} /> : null)}

            {/* Road */}
            <div className="road" />

            {/* Fog of war: unlogged recent days, below the markers. Trade-off: foggy days sit above the phase backgrounds, so the desktop phase hover card does not open over them. */}
            <FogLayer runs={fogList} dayW={DAY_W} animated={animated && logsReady}
              onOpenRun={(run, x) => suppressClick.current ? undefined : onOpenDay(dates[run.start + Math.min(run.end - run.start, Math.max(0, Math.floor(x / DAY_W)))])} />

            {/* Period markers */}
            {timeline.map((d, i) => {
              if (!d.isPeriodStart && !d.isPredictedPeriodStart) return null;
              const ph = PHASES[d.phase] || PHASES.unknown;
              const isPred = d.isFuture;
              const sz = isPred ? 9 : 13;
              return (
                <div key={i} className="p-dot"
                  style={{ left: i * DAY_W + DAY_W / 2, width: sz, height: sz, background: isPred ? "transparent" : ph.color, border: `2px solid ${ph.color}`, boxShadow: isPred ? "none" : `0 0 0 4px ${ph.muted},0 0 12px ${ph.glow}`, opacity: isPred ? .5 : 1 }}
                  onClick={e => { e.stopPropagation(); onSelectMarker(d, i * DAY_W); }}
                  title={isPred ? t("Predicted period") : t("Period: {date}", { date: d.date.toLocaleDateString(intlLocale()) })}
                />
              );
            })}

            {/* Today beacon */}
            <div className="beacon" style={{ left: todayX }}>
              <div className="beacon-line" style={{ background: todayPh.color }} />
              <div className="beacon-dot calm" style={{ background: todayPh.color }} />
              <div className="beacon-lbl" style={{ bottom: "auto", top: "calc(50% + 12px)", background: todayPh.muted, color: todayPh.color, border: `1px solid ${todayPh.border}` }}>{t("NOW")}</div>
            </div>

            {/* Luna, standing on the road at today */}
            <div ref={lunaRef} className="lc-wrap" style={{ position: "absolute", left: todayX - LUNA_SIZE / 2, top: `calc(50% - ${LUNA_SIZE}px + 8px)`, width: LUNA_SIZE, height: LUNA_SIZE, zIndex: 17 }}>
              {/* i18n-note: Luna stays in Latin script as the product/character name; "साथी" is feminine to match Luna's voice elsewhere */}
              <button type="button" aria-label={t("Luna, your companion. Tap to hear a tip.")} aria-expanded={tipOpen}
                onMouseDown={e => e.stopPropagation()}
                onClick={e => { e.stopPropagation(); setTipOpen(o => !o); }}
                style={{ display: "block", width: "100%", height: "100%", padding: 0, border: "none", background: "none", cursor: "pointer", borderRadius: "50%" }}>
                <Companion mood={mood} size={LUNA_SIZE} animate={animated} sparkles={animated && justLogged} />
              </button>
              {/* The live region is always mounted so screen readers announce the tip when it opens. */}
              <div role="status" className="lc-tip" onClick={e => e.stopPropagation()}
                style={{ position: "absolute", bottom: "calc(100% + 6px)", left: "50%", transform: "translateX(-50%)", width: 220, maxWidth: 220, zIndex: 22, color: "var(--cream)", textAlign: "left" }}>
                {tipOpen && (
                  <div className="lc-bubble">
                    <div style={{ fontSize: ".62rem", letterSpacing: ".1em", textTransform: "uppercase", color: todayPh.color, marginBottom: 2 }}>{phText(todayKey).name}</div>
                    {phText(todayKey).tip}
                  </div>
                )}
              </div>
            </div>

            {/* Phase hover card */}
            {hoveredPhase && !(periods.length === 0 && hoveredPhase === "unknown") && (() => {
              const ph = PHASES[hoveredPhase] || PHASES.unknown;
              const scrollLeft = scrollRef.current?.scrollLeft || 0;
              const viewW = scrollRef.current?.clientWidth || 800;
              const cardW = 240;
              const relX = phaseCardX - scrollLeft;
              const clampedLeft = phaseCardX - (relX + cardW > viewW ? cardW + 8 : 0);
              return (
                <div className="ph-card" style={{ left: Math.max(scrollLeft + 8, clampedLeft - 20) }}>
                  <div className="ph-card-title" style={{ color: ph.color }}>{hoveredPhase === "unknown" || ph === PHASES.unknown ? phText(hoveredPhase).name : t("{icon} {phase} · {territory}", { icon: ph.icon, phase: phText(hoveredPhase).name, territory: phText(hoveredPhase).territory })}</div>
                  <div className="ph-card-sub">{phText(hoveredPhase).days}</div>
                  <div className="ph-card-tip">{phText(hoveredPhase).tip}</div>
                </div>
              );
            })()}

            {/* Selected marker card */}
            {selectedInfo && (() => {
              const d = selectedInfo.day;
              const scrollLeft = scrollRef.current?.scrollLeft || 0;
              const visW = scrollRef.current?.clientWidth || 0;
              const cardMaxW = Math.min(280, (visW || 390) - 16);
              const cardLeft = Math.max(scrollLeft + 8, Math.min(selectedInfo.x - 100, scrollLeft + (visW || 390) - cardMaxW - 8));
              return (
                <div className="mk-card" style={{ left: cardLeft, bottom: 14 }} onClick={e => e.stopPropagation()}>
                  <button className="mk-card-close" aria-label={t("Close")} onClick={onDismiss}>×</button>
                  {d.loggedPeriod ? (
                    <>
                      <div className="mk-card-head" style={{ fontSize: ".62rem", letterSpacing: ".1em", textTransform: "uppercase", color: PHASES.menstrual.color, marginBottom: ".45rem", fontWeight: 500 }}>🩸 {t("Logged Period")}</div>
                      <div style={{ fontFamily: "'Cormorant Garamond','Noto Sans Devanagari',serif", fontSize: "1.05rem", marginBottom: ".35rem" }}>{formatLongDate(d.loggedPeriod.start_date)}</div>
                      {d.loggedPeriod.end_date && <div style={{ fontSize: ".7rem", color: "var(--muted)" }}>{t("Ended: {date}", { date: formatLongDate(d.loggedPeriod.end_date) })}</div>}
                      {d.loggedPeriod.flow_intensity && <div style={{ marginTop: ".45rem" }}><span className="badge b-r">{flowLabel(d.loggedPeriod.flow_intensity)}</span></div>}
                      {d.loggedPeriod.pain_level != null && <div style={{ fontSize: ".7rem", color: "var(--muted)", marginTop: ".35rem", fontFamily: "'Fira Code','Noto Sans Devanagari',monospace" }}>{t("Pain: {level}/10", { level: d.loggedPeriod.pain_level })}</div>}
                      {(d.loggedPeriod.symptoms || []).length > 0 && <div style={{ marginTop: ".5rem", display: "flex", flexWrap: "wrap", gap: ".22rem" }}>{d.loggedPeriod.symptoms.slice(0, 4).map(s => <span key={s} className="badge b-m">{symptomLabel(s)}</span>)}</div>}
                      {/* A pending (unsynced) period has a client id the server may not know yet: no delete until it syncs. */}
                      {!d.loggedPeriod.pending && <PeriodDelete period={d.loggedPeriod} token={token} onDeleted={onPeriodDeleted} />}
                    </>
                  ) : <div className="mk-card-head" style={{ fontSize: ".77rem", color: "var(--muted)" }}>{t("Predicted period start")}</div>}
                </div>
              );
            })()}

          </div>
        </div>
      </div>
    </div>
  );
}

// ─── LOG PERIOD MODAL ─────────────────────────────────────────────────────────
function LogModal({ token, onClose, onSave }) {
  useLanguage();
  const offline = useOfflineData();
  const today = localDateString();
  const [startDate, setStartDate] = useState(today); const [endDate, setEndDate] = useState("");
  const [flow, setFlow] = useState("medium"); const [pain, setPain] = useState(3);
  const [symptoms, setSymptoms] = useState([]); const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false); const [err, setErr] = useState("");
  const [stats, setStats] = useState(null); const [statsLoading, setStatsLoading] = useState(true); const [statsErr, setStatsErr] = useState("");
  const toggle = s => setSymptoms(p => p.includes(s) ? p.filter(x => x !== s) : [...p, s]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setStatsLoading(true);
      setStatsErr("");
      try {
        const data = await offline.listPeriods(token);
        if (!cancelled) {
          const st = computePeriodStats(Array.isArray(data) ? data : []);
          setStats(st);
        }
      } catch (e) {
        if (!cancelled) setStatsErr(e.message || t("Unable to load recent pattern"));
      } finally {
        if (!cancelled) setStatsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [token, offline]);
  async function save() {
    if (!startDate) { setErr(t("Start date required")); return; }
    const todayNow = localDateString();
    if (endDate && endDate < startDate) { setErr(t("The end date can't be before the start date.")); return; }
    if (startDate > todayNow || (endDate && endDate > todayNow)) { setErr(t("Dates can't be in the future.")); return; }
    setSaving(true); setErr("");
    // Offline the period is queued (pending) and the map shows it right away; it syncs later.
    try { await offline.createPeriod({ start_date: startDate, end_date: endDate || null, flow_intensity: flow, pain_level: pain, symptoms, notes }, token); onSave(); }
    catch (e) { setErr(e.message); } finally { setSaving(false); }
  }
  return (
    <Modal title={t("Log New Period")} onClose={onClose}
      footer={<><button className="btn btn-g" onClick={onClose}>{t("Cancel")}</button><button className="btn btn-p" onClick={save} disabled={saving}>{saving ? <><Spinner /> {t("Saving…")}</> : t("Save to Journey")}</button></>}>
      <div className="f-row">
        <div className="f"><label>{t("Start Date *")}</label><input type="date" value={startDate} max={today} onChange={e => { const v = e.target.value; setStartDate(v); if (endDate && v > endDate) setEndDate(""); }} /></div>
        <div className="f"><label>{t("End Date")}</label><input type="date" value={endDate} min={startDate} max={today} onChange={e => setEndDate(e.target.value)} /></div>
      </div>
      <div className="f"><label>{t("Flow Intensity")}</label><select value={flow} onChange={e => setFlow(e.target.value)}><option value="light">{t("Light")}</option><option value="medium">{t("Medium")}</option><option value="heavy">{t("Heavy")}</option></select></div>
      <div className="f">
        <label>{t("Pain Level")} — <span style={{ color: "#C4544A", fontFamily: "'Fira Code','Noto Sans Devanagari',monospace" }}>{pain}/10</span></label>
        <input type="range" min="0" max="10" value={pain} onChange={e => setPain(Number(e.target.value))} style={{ accentColor: "#C4544A" }} />
      </div>
      <div className="f"><label>{t("Symptoms")}</label><div className="chips">{SYMPTOMS_LIST.map(s => <button key={s} type="button" className={`chip ${symptoms.includes(s) ? "on" : ""}`} onClick={() => toggle(s)}>{symptomLabel(s)}</button>)}</div></div>
      <div className="f"><label>{t("Notes")}</label><textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder={t("Any additional observations…")} /></div>
      <Err msg={err} />
      <div className="divider" style={{ marginTop: "1.2rem", marginBottom: "1rem" }} />
      <div className="q-sec">
        <div className="q-sec-title">{t("How your cycles usually look")}</div>
        {statsLoading && <div style={{ fontSize: ".75rem", color: "var(--muted)" }}>{t("Reading your recent pattern…")}</div>}
        {!statsLoading && statsErr && <div style={{ fontSize: ".75rem", color: "var(--muted)" }}>{t("We couldn't load past data ({error}). You can still log this period.", { error: statsErr })}</div>}
        {!statsLoading && !statsErr && !stats && (
          <div style={{ fontSize: ".78rem", color: "var(--muted)" }}>
            {t("Once you've logged a few periods, we'll summarise your typical cycle length, bleed days and pain pattern here.")}
          </div>
        )}
        {!statsLoading && stats && (
          <div style={{ display: "flex", flexDirection: "column", gap: ".65rem", fontSize: ".78rem" }}>
            <div style={{ color: "var(--muted)" }}>
              {tn(stats.count, "Based on your {count} logged period.", "Based on your last {count} logged periods.")}
            </div>
            {stats.avgCycle && (
              <div>
                <div className="sbar-lbl">
                  <span>{t("Typical cycle length")}</span>
                  <span style={{ fontFamily: "'Fira Code','Noto Sans Devanagari',monospace", color: "#E8A09A" }}>{tn(stats.avgCycle, "{count} day", "{count} days")}</span>
                </div>
                <div className="sbar-track">
                  <div className="sbar-fill" style={{ width: `${Math.min((stats.avgCycle / 40) * 100, 100)}%` }} />
                </div>
                {(stats.minCycle && stats.maxCycle && stats.minCycle !== stats.maxCycle) && (
                  <div style={{ fontSize: ".7rem", color: "var(--muted)", marginTop: ".2rem" }}>
                    {t("Most cycles fall between {min}–{max} days.", { min: stats.minCycle, max: stats.maxCycle })}
                  </div>
                )}
              </div>
            )}
            {stats.avgDuration && (
              <div>
                <div className="sbar-lbl">
                  <span>{t("Bleeding days")}</span>
                  <span style={{ fontFamily: "'Fira Code','Noto Sans Devanagari',monospace", color: "#E8A09A" }}>{tn(stats.avgDuration, "{count} day", "{count} days")}</span>
                </div>
                <div className="sbar-track">
                  <div className="sbar-fill" style={{ width: `${Math.min((stats.avgDuration / 14) * 100, 100)}%`, background: "linear-gradient(90deg,#C4544A,#E8A09A)" }} />
                </div>
                {(stats.minDuration && stats.maxDuration && stats.minDuration !== stats.maxDuration) && (
                  <div style={{ fontSize: ".7rem", color: "var(--muted)", marginTop: ".2rem" }}>
                    {t("Usually between {min}–{max} days of bleeding.", { min: stats.minDuration, max: stats.maxDuration })}
                  </div>
                )}
              </div>
            )}
            {typeof stats.avgPain === "number" && (
              <div>
                <div className="sbar-lbl">
                  <span>{t("Average pain level")}</span>
                  <span style={{ fontFamily: "'Fira Code','Noto Sans Devanagari',monospace", color: "#E8A09A" }}>{stats.avgPain}/10</span>
                </div>
                <div className="sbar-track">
                  <div className="sbar-fill" style={{ width: `${Math.min((stats.avgPain / 10) * 100, 100)}%`, background: "linear-gradient(90deg,#E07070,#C4544A)" }} />
                </div>
              </div>
            )}
            {stats.commonFlow && (
              <div style={{ display: "flex", alignItems: "center", gap: ".4rem" }}>
                <span className="badge b-r" style={{ textTransform: "capitalize" }}>{flowLabel(stats.commonFlow)}</span>
                <span style={{ fontSize: ".74rem", color: "var(--muted)" }}>{t("This is the most common flow pattern you log.")}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ─── CHAT DRAWER ──────────────────────────────────────────────────────────────
// The welcome message is stored as a marker and rendered through t(), so it follows the app language.
const CHAT_WELCOME = { role: "assistant", welcome: true };

function ChatDrawer({ token, onClose }) {
  useLanguage();
  const defaultMsg = CHAT_WELCOME;
  const quickActions = [
    t("What does my health score mean?"),
    t("How can I track symptoms better?"),
    t("When will my next period arrive?"),
    t("Tips for managing cramps"),
    t("Is my cycle regular?"),
  ];
  const [sessions, setSessions] = useState([]);
  const [currentSessionId, setCurrentSessionId] = useState(null);
  const [input, setInput] = useState(""); const [sending, setSending] = useState(false);
  const [histOpen, setHistOpen] = useState(false);
  // "health" = Health question (answers use the user's logs); "talk" = Just talk (a listener, no cycle data).
  const [mode, setMode] = useState("health");
  const [dismissedSupport, setDismissedSupport] = useState([]);
  // The mode the open conversation is in. When the mode differs at send time, the send opens a new server
  // session (so answers from the other mode are not sent as history) while the messages on screen stay visible.
  // Opening a history item adopts the current mode for it (its original mode is not stored).
  const sessionMode = useRef("health");
  const bottomRef = useRef(null); const taRef = useRef(null);

  useEffect(() => {
    API.chat.history(token).then(h => {
      if (h?.length > 0) {
        const groups = {};
        h.forEach(m => {
          const sid = m.session_id || 'legacy';
          if (!groups[sid]) groups[sid] = [];
          groups[sid].push(m);
        });
        const sessList = Object.keys(groups).map(k => {
          const msgs = groups[k];
          if (msgs[0]?.role === "user") msgs.unshift(defaultMsg);
          return { id: k, messages: msgs };
        });
        sessList.sort((a, b) => new Date(b.messages[b.messages.length - 1].created_at || 0) - new Date(a.messages[a.messages.length - 1].created_at || 0));
        setSessions(sessList);
        if (sessList.length > 0) setCurrentSessionId(sessList[0].id);
      }
    }).catch(() => { });
  }, [token]);
  
  const currentMessages = currentSessionId ? (sessions.find(s => s.id === currentSessionId)?.messages || [defaultMsg]) : [defaultMsg];
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [currentMessages, sending]);

  async function send() {
    const msg = input.trim(); if (!msg || sending) return;
    setInput("");
    
    let activeSid = currentSessionId;
    const carryOver = activeSid && sessionMode.current !== mode ? currentMessages : null;
    sessionMode.current = mode;
    const isNew = !activeSid || !!carryOver;
    const tempSid = isNew ? 'temp-' + Date.now() : activeSid;
    if (isNew) setCurrentSessionId(tempSid);

    const newUserMsg = { role: "user", content: msg, created_at: new Date().toISOString() };
    
    setSessions(prev => {
      const ex = prev.find(s => s.id === tempSid);
      if (ex) return prev.map(s => s.id === tempSid ? { ...s, messages: [...s.messages, newUserMsg] } : s);
      return [{ id: tempSid, messages: [...(carryOver || [defaultMsg]), newUserMsg] }, ...prev];
    });
    
    setSending(true);
    
    try {
      const payload = { question: msg, include_context: true, mode };
      if (!isNew && activeSid !== 'legacy') payload.session_id = activeSid;
      
      const d = await API.chat.send(payload, token);
      const finalSid = d.session_id || tempSid;
      const newAsstMsg = { id: d.message_id, role: "assistant", content: d.answer || d.response || d.message || d.content, created_at: new Date().toISOString(), session_id: finalSid, support: d.support || null };
      
      setSessions(prev => prev.map(s => s.id === tempSid ? { ...s, id: finalSid, messages: [...s.messages, newAsstMsg] } : s));
      if (isNew) setCurrentSessionId(finalSid);
    } catch (e) {
      // The failure is shown once, as an error bubble in the conversation (it follows a language switch).
      setSessions(prev => prev.map(s => s.id === tempSid ? { ...s, messages: [...s.messages, { role: "assistant", errorText: e?.message ?? "" }] } : s));
    } finally {
      setSending(false);
    }
  }

  const isTalking = sending;

  return (
    <>
      <div className="o-backdrop" onClick={onClose} />
      <div className="drawer" style={{ height: "82vh" }}>
        <div className="drawer-handle" onClick={onClose} />
        <div className="drawer-head">
          <div className="chat-head-left">
            <div className={`ca-orbit ${isTalking ? "on" : ""}`}>
              <div className="ca-bubble">
                <div className="ca-face">
                  <div className="ca-hair" />
                  <div className="ca-eye left" />
                  <div className="ca-eye right" />
                  <div className="ca-mouth" />
                  <div className="ca-shoulders" />
                </div>
              </div>
            </div>
            <div className="drawer-title">Luna</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: ".75rem" }}>
            <button type="button" className="chat-hist-toggle" aria-label={t("Conversation history")} aria-expanded={histOpen} onClick={() => setHistOpen(o => !o)}>{t("History")}</button>
            <div className="chat-ai-label" style={{ fontSize: ".65rem", color: "var(--muted)", fontFamily: "'Fira Code','Noto Sans Devanagari',monospace" }}>{t("AI companion")}</div>
            <button className="drawer-close" aria-label={t("Close")} onClick={onClose}>×</button>
          </div>
        </div>
        <div className="chat-layout">
          <div className={`chat-hist-panel${histOpen ? " open" : ""}`}>
            <div className="ch-head">
              <span className="ch-lbl">{t("History")}</span>
              <button type="button" className="chat-hist-back" onClick={() => setHistOpen(false)}>{t("Back to chat")}</button>
              <button className="new-chat-btn" aria-label={t("New chat")} onClick={() => { sessionMode.current = mode; setCurrentSessionId(null); setHistOpen(false); setInput(""); taRef.current?.focus(); }}>+</button>
            </div>
            <div className="ch-list">
              {sessions.length === 0 ? <div className="ch-empty">{t("No messages yet.")}<br />{t("Start a conversation.")}</div> :
                sessions.map((s) => {
                  const firstUserMsg = s.messages.find(m => m.role === "user");
                  const title = firstUserMsg ? firstUserMsg.content : t("New Chat");
                  return <div key={s.id} onClick={() => { if (s.id !== currentSessionId) sessionMode.current = "health"; /* the mode of an old conversation is not stored: treat it as health, so a Just talk send forks */ setCurrentSessionId(s.id); setHistOpen(false); }} className={`ch-item ${s.id === currentSessionId ? "on" : ""}`} {...(firstUserMsg ? { "data-i18n-ignore": "" } : {})}>{title?.slice(0, 44)}{title?.length > 44 ? "…" : ""}</div>
                })}
            </div>
          </div>
          <div className="chat-main">
            <div className="chat-msgs">
              {currentMessages.map((m, i) => (
                <div key={i} className={`bubble ${m.role === "user" ? "user" : "asst"}`} style={{ animationDelay: `${Math.min(i * .03, .15)}s` }}>
                  <div className="bname">{m.role === "user" ? t("You") : "◐ Luna"}</div>
                  {/* i18n-note: the welcome message addresses the user with the neutral "आप कैसा महसूस कर रहे हैं" and uses feminine verbs for Luna (मदद कर सकती हूँ) */}
                  {m.welcome ? <div style={{ whiteSpace: "pre-wrap" }}>{t("Hey there! 👋 I'm Luna. I can help you understand your cycle, your symptoms and how you're feeling.\n\nWhat's on your mind today? 💜")}</div>
                    : "errorText" in m ? <div style={{ whiteSpace: "pre-wrap" }}>{t("⚠ Error: {message}", { message: m.errorText })}</div>
                    : m.role === "assistant" ? <ThinkMsg content={m.content} /> : <div data-i18n-ignore style={{ whiteSpace: "pre-wrap" }}>{m.content}</div>}
                  {/* Show quick actions for the default welcome message */}
                  {m.role === "assistant" && i === 0 && m.welcome && (
                    <div style={{ marginTop: "0.75rem", display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                      {quickActions.map((action, idx) => (
                        <button
                          key={idx}
                          onClick={() => setInput(action)}
                          className="btn btn-sm"
                          style={{
                            fontSize: "0.75rem",
                            padding: "0.4rem 0.8rem",
                            background: "rgba(126, 206, 206, 0.15)",
                            border: "1px solid rgba(126, 206, 206, 0.3)",
                            color: "#7ECECE",
                            borderRadius: "1rem",
                            cursor: "pointer",
                            transition: "all 0.2s ease"
                          }}
                          onMouseOver={(e) => {
                            e.target.style.background = "rgba(126, 206, 206, 0.25)";
                            e.target.style.borderColor = "rgba(126, 206, 206, 0.5)";
                          }}
                          onMouseOut={(e) => {
                            e.target.style.background = "rgba(126, 206, 206, 0.15)";
                            e.target.style.borderColor = "rgba(126, 206, 206, 0.3)";
                          }}
                        >
                          {action}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.support && !dismissedSupport.includes(m.id != null ? `id:${m.id}` : `idx:${currentSessionId}:${i}`) && (
                    <CrisisCard support={m.support} onDismiss={() => { setDismissedSupport(ids => [...ids, m.id != null ? `id:${m.id}` : `idx:${currentSessionId}:${i}`]); taRef.current?.focus(); }} />
                  )}
                  {m.role === "assistant" && m.id && !m.welcome && !("errorText" in m) && (
                    <ReportAnswer key={m.id} label={t("Report this answer")} targetType="chat_message" targetId={m.id} token={token} />
                  )}
                </div>
              ))}
              {sending && <div className="bubble asst"><div className="bname">◐ Luna</div><div className="tdots"><span /><span /><span /></div></div>}
              <div ref={bottomRef} />
            </div>
            <div className="chat-mode" role="group" aria-label={t("Chat mode")}>
              <button type="button" className={`chat-mode-btn${mode === "talk" ? " on" : ""}`} aria-pressed={mode === "talk"} onClick={() => setMode("talk")}>{t("Just talk")}</button>
              <button type="button" className={`chat-mode-btn${mode === "health" ? " on" : ""}`} aria-pressed={mode === "health"} onClick={() => setMode("health")}>{t("Health question")}</button>
            </div>
            <div className="chat-in">
              <textarea ref={taRef} value={input} onChange={e => setInput(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
                placeholder={mode === "talk" ? t("Tell Luna what's on your mind…") : t("Ask Luna about your cycle…")}
                rows={1} style={{ height: "44px" }}
                onInput={e => { e.target.style.height = "44px"; e.target.style.height = Math.min(e.target.scrollHeight, 150) + "px"; }}
              />
              <button className="btn btn-p btn-sm" onClick={send} disabled={sending || !input.trim()} style={{ height: "44px", padding: "0 1rem", flexShrink: 0 }}>
                {sending ? <Spinner /> : t("Send")}
              </button>
            </div>
            {/* i18n-note: literal "not a doctor" / "not a person or a therapist" wording, as the style guide requires */}
            <div className="chat-disclaimer">{mode === "talk"
              ? t("Luna is an AI, not a person or a therapist.")
              : t("Luna is an AI companion, not a doctor. For medical concerns, please see a clinician.")}</div>
          </div>
        </div>
      </div>
    </>
  );
}

// ─── INSIGHTS COMPONENT ──────────────────────────────────────────────────────────
// Labels for a few fixed values the API returns (urgency, confidence, data quality). Unknown values show as returned.
// i18n-note: levelLabel maps urgency / confidence / data-quality words; "Confidence" is भरोसा, "Fair" is ठीक-ठाक, "Limited" is सीमित; unsure these read naturally as tile values
function levelLabel(value) {
  switch (String(value || "").toLowerCase()) {
    case "high": return t("high");
    case "medium": return t("medium");
    case "low": return t("low");
    case "none": return t("none");
    case "excellent": return t("excellent");
    case "good": return t("good");
    case "fair": return t("fair");
    case "limited": return t("limited");
    case "insufficient": return t("insufficient");
    default: return value;
  }
}

// ruleBasedEnglish: the text comes from the backend's fixed English rules (questionnaire result), not the AI, so it is marked lang=en.
const Insights = ({ raw, medicalAnalysis, userReport, ruleBasedEnglish = false }) => { 
  useLanguage();
  let p = null; 
  try { 
    p = typeof raw === "string" ? JSON.parse(raw) : raw; 
  } catch (e) { } 
  
  // Use structured data if available, fallback to parsed raw data
  const medicalData = medicalAnalysis || p?.medical_analysis || {};
  const userData = userReport || p?.user_report || p;
  
  return (
    <div>
      {/* User-friendly report */}
      {userData.simple_summary && <div className="ins-quote" data-i18n-ignore>{userData.simple_summary}</div>}
      
      {userData.key_insights?.length > 0 && (
        <>
          <div className="ins-lbl">{t("Key Insights")}</div>
          {userData.key_insights.map((it, i) => (
            <div key={i} className="ins-row">
              <span style={{ color: "#7ECECE", flexShrink: 0 }}>◆</span>
              <span data-i18n-ignore>{it}</span>
            </div>
          ))}
          <div className="divider" />
        </>
      )}
      
      {userData.why_this_result?.length > 0 && (
        <>
          <div className="ins-lbl">{t("Why This Result")}</div>
          {userData.why_this_result.map((it, i) => (
            <div key={i} className="ins-row">
              <span style={{ color: "#D4A040", flexShrink: 0 }}>•</span>
              <span data-i18n-ignore>{it}</span>
            </div>
          ))}
          <div className="divider" />
        </>
      )}
      
      {userData.recommendations?.length > 0 && (
        <>
          <div className="ins-lbl">{t("Recommendations")}</div>
          {userData.recommendations.map((it, i) => (
            <div key={i} className="ins-row">
              <span style={{ color: "#5FA87A", flexShrink: 0 }}>✓</span>
              <span data-i18n-ignore>{it}</span>
            </div>
          ))}
          <div className="divider" />
        </>
      )}
      
      {/* Probabilistic Disclaimer */}
      {userData.prediction_disclaimer && (
        <>
          <div className="ins-lbl">{t("Prediction Notice")}</div>
          <div className="ins-row" style={{ fontSize: ".8rem", fontStyle: "italic", color: "var(--muted)" }}>
            <span style={{ color: "#FFB84D", flexShrink: 0 }}>ℹ️</span>
            <span data-i18n-ignore>{userData.prediction_disclaimer}</span>
          </div>
          <div className="divider" />
        </>
      )}
      
      {/* Medical Analysis Section */}
      {(medicalData.clinical_findings?.length > 0 || medicalData.risk_factors?.length > 0 || medicalData.medical_recommendations?.length > 0) && (
        <>
          <div className="ins-lbl" style={{ color: "#E07070" }}>{/* i18n-note: MedGemma is a model name and stays in Latin script */}{t("Medical Analysis (MedGemma)")}</div>
          
          {medicalData.clinical_findings?.length > 0 && (
            <>
              <div style={{ fontSize: ".75rem", color: "var(--muted)", marginBottom: ".4rem" }}>{t("Clinical Findings:")}</div>
              {medicalData.clinical_findings.map((it, i) => (
                <div key={i} className="ins-row" style={{ fontSize: ".8rem" }}>
                  <span style={{ color: "#E07070", flexShrink: 0 }}>▸</span>
                  <span data-i18n-ignore>{it}</span>
                </div>
              ))}
            </>
          )}
          
          {medicalData.risk_factors?.length > 0 && (
            <>
              <div style={{ fontSize: ".75rem", color: "var(--muted)", marginBottom: ".4rem", marginTop: ".6rem" }}>{t("Risk Factors:")}</div>
              {medicalData.risk_factors.map((it, i) => (
                <div key={i} className="ins-row" style={{ fontSize: ".8rem" }}>
                  <span style={{ color: "#D4A040", flexShrink: 0 }}>⚠</span>
                  <span data-i18n-ignore>{it}</span>
                </div>
              ))}
            </>
          )}
          
          {medicalData.medical_recommendations?.length > 0 && (
            <>
              <div style={{ fontSize: ".75rem", color: "var(--muted)", marginBottom: ".4rem", marginTop: ".6rem" }}>{t("Medical Recommendations:")}</div>
              {medicalData.medical_recommendations.map((it, i) => (
                <div key={i} className="ins-row" style={{ fontSize: ".8rem" }}>
                  <span style={{ color: "#4A9E6E", flexShrink: 0 }}>‣</span>
                  <span data-i18n-ignore>{it}</span>
                </div>
              ))}
            </>
          )}
          
          {medicalData.urgency && medicalData.urgency !== "none" && (
            <div style={{ 
              padding: ".6rem .8rem", 
              background: medicalData.urgency === "high" ? "rgba(224,112,112,.1)" : "rgba(212,160,64,.1)", 
              borderLeft: `2px solid ${medicalData.urgency === "high" ? "#E07070" : "#D4A040"}`, 
              borderRadius: "0 6px 6px 0", 
              fontSize: ".75rem", 
              lineHeight: 1.6,
              marginTop: ".6rem"
            }}>
              <span style={{ fontSize: ".62rem", textTransform: "uppercase", letterSpacing: ".1em", color: medicalData.urgency === "high" ? "#E07070" : "#D4A040", display: "block", marginBottom: ".2rem", fontWeight: 500 }}>
                {/* i18n-note: "Urgency Level" is rendered as "ध्यान देने की ज़रूरत" (how much attention is needed) to stay calm rather than clinical */}
                {t("Urgency Level: {level}", { level: levelLabel(medicalData.urgency) })}
              </span>
              {medicalData.urgency === "high" ? t("Consider consulting with a healthcare provider soon.") : t("Monitor symptoms and consult if they worsen.")}
            </div>
          )}
          
          <div className="divider" />
        </>
      )}
      
      {userData.what_to_expect && (
        <>
          <div className="ins-lbl">{t("What to Expect")}</div>
          <div style={{ fontSize: ".82rem", lineHeight: 1.6, color: "var(--cream)", padding: ".4rem 0" }} data-i18n-ignore>
            {userData.what_to_expect}
          </div>
          <div className="divider" />
        </>
      )}
      
      {userData.next_steps?.length > 0 && (
        <>
          <div className="ins-lbl">{t("Next Steps")}</div>
          {userData.next_steps.map((it, i) => (
            <div key={i} className="ins-row">
              <span style={{ color: "#7C66C0", flexShrink: 0 }}>→</span>
              <span data-i18n-ignore {...(ruleBasedEnglish ? { lang: "en" } : {})}>{it}</span>
            </div>
          ))}
        </>
      )}
      
      {userData.when_to_see_doctor && (
        <div style={{ 
          padding: ".8rem 1rem", 
          background: "rgba(224,112,112,.07)", 
          borderLeft: "2px solid #E07070", 
          borderRadius: "0 6px 6px 0", 
          fontSize: ".8rem", 
          lineHeight: 1.65 
        }}>
          <span style={{ fontSize: ".62rem", textTransform: "uppercase", letterSpacing: ".1em", color: "#E07070", display: "block", marginBottom: ".3rem", fontWeight: 500 }}>
            {t("When to See a Doctor")}
          </span>
          <span data-i18n-ignore>{userData.when_to_see_doctor}</span>
        </div>
      )}
    </div>
  );
};

// ─── ANALYSIS DRAWER ──────────────────────────────────────────────────────────
function AnalysisDrawer({ token, onClose }) {
  useLanguage();
  const [latest, setLatest] = useState(null); const [loading, setLoading] = useState(true);
  const [history, setHistory] = useState([]);
  const [tab, setTab] = useState("overview");
  const [selected, setSelected] = useState(null);
  const [generating, setGenerating] = useState(false); const [err, setErr] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [listRes, latestRes] = await Promise.allSettled([
        API.analysis.list(token),
        API.analysis.latest("cycle_health", token)
      ]);
      if (listRes.status === "fulfilled") setHistory(Array.isArray(listRes.value) ? listRes.value : []);
      if (latestRes.status === "fulfilled") setLatest(latestRes.value);
    }
    catch (e) { setErr(e.message); } finally { setLoading(false); }
  }, [token]);
  useEffect(() => { load(); }, [load]);

  async function generate() {
    setGenerating(true); setErr("");
    try {
      const r = await API.analysis.generate({ analysis_type: "cycle_health" }, token);
      setLatest(r);
      setHistory(prev => [r, ...prev]);
      setSelected(r);
      setTab("overview");
    }
    catch (e) { setErr(e.message); } finally { setGenerating(false); }
  }

  const active = selected || latest;
  const score = active?.cycle_health_score ?? null;
  const ScoreRing = ({ score = null }) => { const hasScore = typeof score === "number" && Number.isFinite(score); const r = 44, c = 2 * Math.PI * r, off = c - ((hasScore ? score : 0) / 100) * c; return (<div className="score-ring"><svg width="108" height="108" viewBox="0 0 108 108"><circle cx="54" cy="54" r={r} fill="none" stroke="rgba(255,255,255,.05)" strokeWidth="7" /><circle cx="54" cy="54" r={r} fill="none" stroke="url(#rg2)" strokeWidth="7" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={off} style={{ transition: "stroke-dashoffset 1.2s cubic-bezier(.4,0,.2,1)" }} /><defs><linearGradient id="rg2" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stopColor="#C4544A" /><stop offset="100%" stopColor="#7ECECE" /></linearGradient></defs></svg><div className="score-num"><span className="n">{hasScore ? score : "—"}</span>{hasScore ? <span className="s">/ 100</span> : null}</div></div>); };

  const fmt = d => { try { return new Date(d + "T00:00:00").toLocaleDateString(dateLocale(), { month: "short", day: "numeric" }); } catch { return d; } };
  const fmtDT = d => { try { return new Date(d).toLocaleString(dateLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return d; } };

  return (
    <>
      <div className="o-backdrop" onClick={onClose} />
      <div className="drawer" style={{ height: "84vh" }}>
        <div className="drawer-handle" onClick={onClose} />
        <div className="drawer-head">
          <div className="drawer-title">{t("AI Analysis")}</div>
          <div style={{ display: "flex", alignItems: "center", gap: ".75rem" }}>
            <button className="btn btn-p btn-sm" onClick={generate} disabled={generating}>{generating ? <><Spinner />{t("Analysing…")}</> : <>✦ {t("Run Analysis")}</>}</button>
            <button className="drawer-close" aria-label={t("Close")} onClick={onClose}>×</button>
          </div>
        </div>
        <div className="drawer-body">
          {loading ? <LoadingC text={t("Loading analyses…")} /> : <>
            <Err msg={err} />
            {generating && <div style={{ display: "flex", alignItems: "center", gap: "1rem", padding: ".9rem 1.1rem", background: "rgba(126,206,206,.05)", border: "1px solid rgba(126,206,206,.15)", borderRadius: "var(--r)", marginBottom: "1rem" }}><Spinner /><div><div style={{ fontSize: ".82rem", color: "#7ECECE" }}>{t("Running MedGemma…")}</div><div style={{ fontSize: ".7rem", color: "var(--muted)" }}>{t("5–15 seconds")}</div></div></div>}
            <div style={{ display: "flex", gap: ".4rem", marginBottom: "1rem", borderBottom: "1px solid var(--border)" }}>
              <button
                className="btn btn-g btn-sm"
                onClick={() => setTab("overview")}
                style={{
                  borderColor: tab === "overview" ? "rgba(196,84,74,.4)" : "var(--border)",
                  color: tab === "overview" ? "#C4544A" : "var(--muted)",
                  background: tab === "overview" ? "rgba(196,84,74,.08)" : "transparent",
                  marginBottom: "-1px"
                }}
              >
                {t("Overview")}
              </button>
              <button
                className="btn btn-g btn-sm"
                onClick={() => setTab("history")}
                style={{
                  borderColor: tab === "history" ? "rgba(196,84,74,.4)" : "var(--border)",
                  color: tab === "history" ? "#C4544A" : "var(--muted)",
                  background: tab === "history" ? "rgba(196,84,74,.08)" : "transparent",
                  marginBottom: "-1px"
                }}
              >
                {t("History")}
              </button>
            </div>
            {tab === "overview" && (
              active ? (
                <>
                  <div style={{ display: "flex", gap: "1.5rem", alignItems: "flex-start", flexWrap: "wrap", marginBottom: "1.2rem" }}>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: ".4rem" }}>
                      <ScoreRing score={score} />
                      {score == null && <div style={{ fontSize: ".66rem", color: "var(--muted)", textAlign: "center", maxWidth: 120 }}>{t("Needs 3+ cycles for a score")}</div>}
                    </div>
                    <div style={{ flex: 1, minWidth: 180 }}>
                      {active.avg_cycle_length && <div className="sbar"><div className="sbar-lbl"><span>{t("Avg Cycle")}</span><span style={{ fontFamily: "'Fira Code','Noto Sans Devanagari',monospace", color: "#E8A09A" }}>{t("{days}d", { days: active.avg_cycle_length })}</span></div><div className="sbar-track"><div className="sbar-fill" style={{ width: `${Math.min((active.avg_cycle_length / 35) * 100, 100)}%` }} /></div></div>}
                      {active.cycle_std_deviation != null && <div className="sbar"><div className="sbar-lbl"><span>{t("Regularity")}</span><span style={{ fontFamily: "'Fira Code','Noto Sans Devanagari',monospace", color: "#E8A09A" }}>σ={active.cycle_std_deviation}</span></div><div className="sbar-track"><div className="sbar-fill" style={{ width: `${Math.max(0, 100 - active.cycle_std_deviation * 10)}%`, background: "linear-gradient(90deg,#4A9E6E,#7ECECE)" }} /></div></div>}
                    </div>
                  </div>
                  {active.predictions && <div style={{ display: "flex", flexWrap: "wrap", gap: ".6rem", marginBottom: "1.1rem" }}>
                    {active.predictions.predicted_next_period && <div className="pred-tile"><div className="pred-lbl">📅 {t("Next Period")}</div><div className="pred-val">{fmt(active.predictions.predicted_next_period)}</div></div>}
                    {active.predictions.prediction_range && (
                      <div className="pred-tile">
                        <div className="pred-lbl">📅 {t("Range")}</div>
                        <div className="pred-val">{fmt(active.predictions.prediction_range.earliest)} - {fmt(active.predictions.prediction_range.latest)}</div>
                      </div>
                    )}
                    {active.predictions.ovulation_date && <div className="pred-tile"><div className="pred-lbl">✦ {t("Ovulation")}</div><div className="pred-val">{fmt(active.predictions.ovulation_date)}</div></div>}
                    {active.predictions.confidence && (
                      <div className="pred-tile">
                        <div className="pred-lbl">{t("Confidence")}</div>
                        <div className="pred-val" style={{ textTransform: "capitalize" }}>
                          {t("{level} ({percentage}%)", { level: levelLabel(active.predictions.confidence.level), percentage: active.predictions.confidence.percentage })}
                        </div>
                      </div>
                    )}
                    {active.predictions.statistics?.data_quality && (
                      <div className="pred-tile">
                        <div className="pred-lbl">{t("Data Quality")}</div>
                        <div className="pred-val" style={{ textTransform: "capitalize" }}>
                          {levelLabel(active.predictions.statistics.data_quality)}
                        </div>
                      </div>
                    )}
                  </div>}
                  <div className="divider" />
                  {active.llm_response && <Insights raw={active.llm_response} medicalAnalysis={active.medical_analysis} userReport={active.user_report} />}
                  {active.llm_response && active.id && (
                    <ReportAnswer key={active.id} label={t("Report a problem")} targetType="analysis" targetId={active.id} token={token} />
                  )}
                </>
              ) : (
                <div className="empty"><div className="ei">🔮</div><p>{t("No insights yet.")}<br />{(() => {
                  const [before, after] = t("Log at least two periods (about a month apart), then tap {action}.", { action: "\u0000" }).split("\u0000");
                  return <>{before}<strong style={{ color: "#7ECECE" }}>{t("Run Analysis")}</strong>{after}</>;
                })()}</p></div>
              )
            )}
            {tab === "history" && (
              history && history.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: ".7rem" }}>
                  {history.map(a => (
                    <button
                      key={a.id}
                      type="button"
                      className="q-sec"
                      style={{
                        marginBottom: 0,
                        textAlign: "left",
                        width: "100%",
                        background: selected && selected.id === a.id ? "rgba(196,84,74,.06)" : "rgba(255,255,255,.02)",
                        borderColor: selected && selected.id === a.id ? "rgba(196,84,74,.4)" : "var(--border)",
                        cursor: "pointer"
                      }}
                      onClick={() => { setSelected(a); setTab("overview"); }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: ".4rem" }}>
                        <div style={{ fontSize: ".8rem", color: "var(--cream)" }}>
                          {a.analysis_type === "cycle_health" ? t("Cycle health analysis") : (a.analysis_type || t("Analysis"))}
                        </div>
                        <div style={{ fontSize: ".7rem", color: "var(--muted)", fontFamily: "'Fira Code','Noto Sans Devanagari',monospace" }}>{fmtDT(a.created_at)}</div>
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: ".5rem", alignItems: "center" }}>
                        {typeof a.cycle_health_score === "number" && (
                          <span className="badge b-g">{t("Score {score}/100", { score: a.cycle_health_score })}</span>
                        )}
                        {a.predictions?.predicted_next_period && (
                          <span className="badge b-m">{t("Next period: {date}", { date: fmt(a.predictions.predicted_next_period) })}</span>
                        )}
                        {Array.isArray(a.risk_flags) && a.risk_flags.length > 0 && (
                          <span className="badge b-r">{t("Risk flags:")} <span data-i18n-ignore>{a.risk_flags.slice(0, 2).join(", ")}{a.risk_flags.length > 2 ? " +" : ""}</span></span>
                        )}
                      </div>
                      {a.llm_response && (
                        <div style={{ marginTop: ".5rem", fontSize: ".75rem", color: "var(--muted)", maxHeight: 88, overflow: "hidden", maskImage: "linear-gradient(to bottom, black 70%, transparent)" }} data-i18n-ignore>
                          {(() => {
                            try {
                              const parsed = JSON.parse(a.llm_response);
                              const rep = parsed.user_report || parsed;
                              return rep.simple_summary || rep.summary || a.llm_response.slice(0, 240);
                            } catch {
                              return a.llm_response.slice(0, 240);
                            }
                          })()}
                          {a.llm_response.length > 240 ? "…" : ""}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="empty">
                  <div className="ei">📚</div>
                  <p>{t("No past analyses yet.")}<br />{t("As you run analyses, they’ll appear here with scores and key dates.")}</p>
                </div>
              )
            )}
          </>}
        </div>
      </div>
    </>
  );
}

// ─── PROFILE DRAWER ───────────────────────────────────────────────────────────
function ProfileDrawer({ token, onClose, email, onLogout, consents, onSetConsent, reminderPrefs, onReminderPrefsChange, appearance, onAppearanceChange, initialView = "main", onOpenPlan }) {
  useLanguage();
  const [view, setView] = useState(initialView);
  const [saving, setSaving] = useState(false); const [err, setErr] = useState(null); const [done, setDone] = useState(false);
  const [age, setAge] = useState(25); const [sex, setSex] = useState("female"); const [wt, setWt] = useState(60); const [ht, setHt] = useState(165);
  const [lmp, setLmp] = useState(""); const [cl, setCl] = useState(28); const [cv, setCv] = useState(2);
  const [bd, setBd] = useState(5); const [bv, setBv] = useState("moderate"); const [prod, setProd] = useState(4);
  const [clots, setClots] = useState(false); const [ib, setIb] = useState(false);
  const [cramp, setCramp] = useState(true); const [psev, setPsev] = useState(3); const [pt, setPt] = useState("during_menses"); const [pe, setPe] = useState("partial");
  const [nausea, setNausea] = useState(false); const [vomit, setVomit] = useState(false); const [faint, setFaint] = useState(false); const [diarr, setDiarr] = useState(false);
  const [ms, setMs] = useState(1); const [sad, setSad] = useState(0); const [ang, setAng] = useState(0); const [anx, setAnx] = useState(1);
  const [conc, setConc] = useState(0); const [bt, setBt] = useState(1); const [bloat, setBloat] = useState(2); const [head, setHead] = useState(1);
  const [interf, setInterf] = useState(false); const [intSev, setIntSev] = useState(3);
  const [notes, setNotes] = useState(""); const [consent, setConsent] = useState(false);
  const [questionnaireAnalysis, setQuestionnaireAnalysis] = useState(null);

  async function submitQ(e) {
    e.preventDefault(); if (!lmp) { setErr({ code: "lmp" }); return; }
    if (!consent) { setErr({ code: "consent" }); return; }
    setSaving(true); setErr(null);
    const payload = { basic_demographic: { age, biological_sex: sex, weight_kg: wt, height_cm: ht }, cycle_pattern: { last_menstrual_period: lmp, typical_cycle_length: cl, cycle_variability_days: cv, typical_bleeding_duration: bd, bleeding_volume: bv, sanitary_products_per_day: prod, passes_large_clots: clots, intermenstrual_bleeding: ib }, pain_symptoms: { has_cramping: cramp, pain_severity: psev, pain_timing: pt, painkiller_effectiveness: pe, has_nausea: nausea, has_vomiting: vomit, has_fainting: faint, has_diarrhea: diarr }, pms_symptoms: { mood_swings: ms, severe_sadness: sad, anger: ang, anxiety: anx, poor_concentration: conc, breast_tenderness: bt, bloating: bloat, headaches: head, interferes_with_daily_activities: interf, interference_severity: interf ? intSev : null }, optional_data: { additional_notes: notes || null, data_consent_given: consent } };
    try {
      const response = await API.questionnaires.submit(payload, token);
      setQuestionnaireAnalysis(response.analysis);
      setDone(true);
    } catch (e) {
      setErr({ text: e.message });
    } finally {
      setSaving(false);
    }
  }

  // err is { code } for our own messages and { text } for server text (already translated)
  const errText = err && (err.code === "lmp" ? t("Last period date required") : err.code === "consent" ? t("Please tick the consent box to save your health profile.") : err.text);
  const R = (label, val, set, min, max) => (<div className="f"><label>{label}: <span style={{ color: "#C4544A", fontFamily: "'Fira Code','Noto Sans Devanagari',monospace" }}>{val}/{max}</span></label><input type="range" min={min} max={max} value={val} onChange={e => set(Number(e.target.value))} style={{ accentColor: "#C4544A" }} /></div>);
  const CB = (label, val, set) => (<div className="f"><label style={{ display: "flex", alignItems: "center", gap: ".5rem", cursor: "pointer", textTransform: "none", letterSpacing: 0 }}><input type="checkbox" checked={val} onChange={e => set(e.target.checked)} style={{ width: "auto", accentColor: "#C4544A" }} /><span style={{ fontSize: ".82rem", color: "var(--cream)" }}>{label}</span></label></div>);

  return (
    <>
      <div className="o-backdrop" onClick={onClose} />
      <div className="drawer" style={{ height: "88vh" }}>
        <div className="drawer-handle" onClick={onClose} />
        <div className="drawer-head">
          <div className="drawer-title">{view === "questionnaire" ? t("Health Profile") : t("Profile")}</div>
          <div style={{ display: "flex", alignItems: "center", gap: ".75rem" }}>
            {view === "main" && <button className="btn btn-g btn-sm" onClick={() => setView("questionnaire")}>{t("Health Profile →")}</button>}
            {view === "questionnaire" && <button className="btn btn-g btn-sm" onClick={() => setView("main")}>{t("← Back")}</button>}
            <button className="drawer-close" aria-label={t("Close")} onClick={onClose}>×</button>
          </div>
        </div>
        <div className="drawer-body">
          {view === "main" && (
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "1.5rem" }}>
                <div style={{ width: 50, height: 50, borderRadius: "50%", background: "linear-gradient(135deg,#C4544A,#7C66C0)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.15rem", fontWeight: 600, color: "#fff", flexShrink: 0 }}>{email[0]?.toUpperCase()}</div>
                <div><div style={{ fontFamily: "'Cormorant Garamond','Noto Sans Devanagari',serif", fontSize: "1.1rem" }}>{email}</div><div style={{ fontSize: ".7rem", color: "var(--muted)", marginTop: ".1rem" }}>{t("Luna Health member")}</div></div>
              </div>
              <div className="divider" />
              <div style={{ display: "flex", flexDirection: "column", gap: ".45rem" }}>
                <button className="btn btn-g" style={{ justifyContent: "flex-start", gap: ".6rem" }} onClick={() => setView("questionnaire")}><span aria-hidden="true" className="btn-ico">📋</span>{t("Update Health Profile")}</button>
                <button className="btn btn-g" style={{ justifyContent: "flex-start", gap: ".6rem", color: "#E07070", borderColor: "rgba(224,112,112,.2)" }} onClick={onLogout}><span aria-hidden="true" className="btn-ico">⏻</span>{t("Sign Out")}</button>
              </div>
              <div className="divider" />
              <PlayfulSettings />
              <div className="divider" />
              <div style={{ display: "flex", flexDirection: "column", gap: ".5rem" }}>
                <div className="ins-lbl">{t("Language")}</div>
                <LanguageSwitcher />
              </div>
              <div className="divider" />
              <AppearancePanel appearance={appearance} onChange={onAppearanceChange} />
              {isNative() && <div className="divider" />}
              <RemindersPanel prefs={reminderPrefs} onChange={onReminderPrefsChange} />
              <div className="divider" />
              <PlanRow onUpgrade={onOpenPlan} />
              <PrivacyPanel token={token} consents={consents} onSetConsent={onSetConsent} onAccountDeleted={onLogout} />
            </div>
          )}
          {view === "questionnaire" && (done ? (
            <div style={{ paddingTop: "2rem" }}>
              <div className="ei">🌸</div>
              <h3 style={{ fontFamily: "'Cormorant Garamond','Noto Sans Devanagari',serif", fontSize: "1.25rem", color: "#E8A09A", marginBottom: ".6rem", fontWeight: 400 }}>{t("Profile Saved")}</h3>
              <p>{t("Your health profile has been updated.")}</p>
              
              {questionnaireAnalysis && (
                <div style={{ marginTop: "1.5rem" }}>
                  <div className="ins-lbl">{t("Initial Analysis")}</div>
                  <Insights 
                    ruleBasedEnglish
                    raw={JSON.stringify(questionnaireAnalysis)} 
                    medicalAnalysis={questionnaireAnalysis.medical_analysis} 
                    userReport={questionnaireAnalysis} 
                  />
                </div>
              )}
              
              <button className="btn btn-p" style={{ marginTop: "1.2rem" }} onClick={() => setDone(false)}>{t("Update Again")}</button>
            </div>
          ) : (
            <form onSubmit={submitQ}>
              <div style={{ fontSize: ".78rem", color: "var(--muted)", marginBottom: ".8rem", padding: ".6rem .75rem", borderRadius: "8px", background: "rgba(255,255,255,.02)", border: "1px dashed var(--border)" }}>
                {(() => {
                  const [before, after] = t("This is your health questionnaire. It helps Luna understand your body and symptoms. You can always edit these answers later under {name}.", { name: "\u0000" }).split("\u0000");
                  return <>{before}<strong>{t("Profile → Health Profile")}</strong>{after}</>;
                })()}
              </div>
              <div className="q-sec"><div className="q-sec-title">{t("Basic Info")}</div>
                <div className="f-row"><div className="f"><label>{t("Age")}</label><input type="number" value={age} onChange={e => setAge(Number(e.target.value))} min="18" max="100" required /></div><div className="f"><label>{t("Biological Sex")}</label><select value={sex} onChange={e => setSex(e.target.value)}><option value="female">{t("Female")}</option><option value="male">{t("Male")}</option><option value="other">{t("Other")}</option></select></div></div>
                <div className="f-row"><div className="f"><label>{t("Weight (kg)")}</label><input type="number" value={wt} onChange={e => setWt(Number(e.target.value))} min="30" max="200" /></div><div className="f"><label>{t("Height (cm)")}</label><input type="number" value={ht} onChange={e => setHt(Number(e.target.value))} min="100" max="250" /></div></div>
              </div>
              <div className="q-sec"><div className="q-sec-title">{t("Cycle Pattern")}</div>
                <div className="f"><label>{t("Last Menstrual Period *")}</label><input type="date" value={lmp} onChange={e => setLmp(e.target.value)} required /></div>
                <div className="f-row"><div className="f"><label>{t("Cycle Length (days)")}</label><input type="number" value={cl} onChange={e => setCl(Number(e.target.value))} min="10" max="120" /></div><div className="f"><label>{t("Variability (days)")}</label><input type="number" value={cv} onChange={e => setCv(Number(e.target.value))} min="0" max="30" /></div></div>
                <div className="f-row"><div className="f"><label>{t("Bleed Duration")}</label><input type="number" value={bd} onChange={e => setBd(Number(e.target.value))} min="1" max="15" /></div><div className="f"><label>{t("Bleed Volume")}</label><select value={bv} onChange={e => setBv(e.target.value)}><option value="light">{t("Light")}</option><option value="moderate">{t("Moderate")}</option><option value="heavy">{t("Heavy")}</option></select></div></div>
                {CB(t("Passes large clots"), clots, setClots)}{CB(t("Intermenstrual bleeding"), ib, setIb)}
              </div>
              <div className="q-sec"><div className="q-sec-title">{t("Pain & Symptoms")}</div>
                {CB(t("Has cramping"), cramp, setCramp)}{R(t("Pain Severity"), psev, setPsev, 0, 10)}
                <div className="f"><label>{t("Pain Timing")}</label><select value={pt} onChange={e => setPt(e.target.value)}><option value="before_menses">{t("Before")}</option><option value="during_menses">{t("During")}</option><option value="after_menses">{t("After")}</option></select></div>
                <div className="f"><label>{t("Painkiller Effectiveness")}</label><select value={pe} onChange={e => setPe(e.target.value)}><option value="none">{t("None")}</option><option value="partial">{t("Partial")}</option><option value="complete">{t("Complete")}</option></select></div>
                <div className="f-row">{CB(t("Nausea"), nausea, setNausea)}{CB(t("Vomiting"), vomit, setVomit)}</div>
              </div>
              <div className="q-sec"><div className="q-sec-title">{t("PMS Symptoms (0–3)")}</div>
                {R(t("Mood Swings"), ms, setMs, 0, 3)}{R(t("Anxiety"), anx, setAnx, 0, 3)}{R(t("Bloating"), bloat, setBloat, 0, 3)}{R(t("Headaches"), head, setHead, 0, 3)}
                {CB(t("Interferes with daily life"), interf, setInterf)}
                {interf && R(t("Interference Severity"), intSev, setIntSev, 0, 10)}
              </div>
              <div className="q-sec">
                <div className="f"><label>{t("Additional Notes")}</label><textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder={t("Any other health information…")} /></div>
                {CB(t("I consent to data analysis"), consent, setConsent)}
              </div>
              <Err msg={errText} />
              <button className="btn btn-p btn-full" type="submit" disabled={saving} style={{ marginTop: ".5rem" }}>{saving ? <><Spinner />{t("Saving…")}</> : t("Save Health Profile")}</button>
            </form>
          ))}
        </div>
      </div>
    </>
  );
}

const isNetworkError = e => !!e && e.name === "ApiError" && e.status === 0;

// ─── MAIN JOURNEY APP ─────────────────────────────────────────────────────────
// One offline facade per signed-in session; `onOfflineRegister` hands { pendingSummary, wipe } to the root for sign-out.
function JourneyApp({ token, email, onLogout, onOfflineRegister }) {
  return (
    <OfflineProvider email={email} token={token} onRegister={onOfflineRegister}>
      <BillingProvider token={token} email={email}>
        <JourneyScreens token={token} email={email} onLogout={onLogout} />
      </BillingProvider>
    </OfflineProvider>
  );
}

function JourneyScreens({ token, email, onLogout }) {
  useLanguage();
  const data = useOfflineData();
  const [periods, setPeriods] = useState([]); const [loading, setLoading] = useState(true);
  const [overlay, setOverlay] = useState(null);
  const [dayDate, setDayDate] = useState(null);
  const [logsVersion, setLogsVersion] = useState(0);
  // Moves when a background sync sent or dropped changes: screens reload what they show (pending marks, periods)
  // without the celebration and reminder replans that logsVersion triggers.
  const [syncVersion, setSyncVersion] = useState(0);
  const [mapLogs, setMapLogs] = useState({});
  const [logsReady, setLogsReady] = useState(false);
  const [justLogged, setJustLogged] = useState(false);
  const logsReq = useRef(0);
  const logsReadyRef = useRef(false);
  const { mode: playfulMode } = usePlayful();
  const [selectedInfo, setSelectedInfo] = useState(null);
  const [showIntro, setShowIntro] = useState(false);
  const [forceQuestionnaire, setForceQuestionnaire] = useState(false);
  const [profileIncomplete, setProfileIncomplete] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(() => {
    try { return window.sessionStorage.getItem("luna_profile_banner_dismissed") === "1"; } catch (e) { return false; }
  });
  const { consents, error: consentError, reload: reloadConsents, setConsent } = useConsents(token);
  const [pendingAi, setPendingAi] = useState(null);
  const billing = useBilling();
  // The AI screen the paywall continues to once the server says the plan is active ("" from Profile: just close).
  const [paywallTarget, setPaywallTarget] = useState("");
  const [paywallFrom, setPaywallFrom] = useState(""); // "profile": the drawer closed, so focus returns to the dock tab
  const profileTabRef = useRef(null);
  // An AI tap made while the plan status is still loading waits for it (no paywall flash); the button shows busy.
  const [aiWaiting, setAiWaiting] = useState(null);
  const gateSeq = useRef(0);
  const overlayRef = useRef(overlay);
  overlayRef.current = overlay;
  // plan_required loop guard: one paywall per burst of 403s; re-armed by the next AI tap.
  const planPromptArmed = useRef(true);

  const periodsLoaded = useRef(false);
  const loadPeriods = useCallback(async () => {
    if (!periodsLoaded.current) setLoading(true); // only the first load blanks the screen; reloads keep the map mounted
    // Offline: the cached list plus queued periods (pending: true), which render like any other period.
    try { const d = await data.listPeriods(token); setPeriods(Array.isArray(d) ? d.sort((a, b) => new Date(b.start_date) - new Date(a.start_date)) : []); }
    catch (e) { } finally { periodsLoaded.current = true; setLoading(false); }
  }, [token, data]);
  useEffect(() => { loadPeriods(); }, [loadPeriods]);
  const { status: offlineStatus } = useOffline();
  const seenRevision = useRef(offlineStatus.revision);
  useEffect(() => {
    if (seenRevision.current === offlineStatus.revision) return;
    seenRevision.current = offlineStatus.revision;
    loadPeriods();
    setSyncVersion(v => v + 1);
  }, [offlineStatus.revision, loadPeriods]);
  const [reminderPrefs, setReminderPrefs] = useState(loadPrefs);
  const [appearance, setAppearanceState] = useState("default");
  useEffect(() => {
    if (!isNative()) return undefined;
    let alive = true;
    getAppearance().then(a => { if (alive) setAppearanceState(a); }, () => {});
    return () => { alive = false; };
  }, []);
  useReminders({ token, periods, prefs: reminderPrefs, appearance, logsVersion });

  // Logs for the map window (fog of war). A newer request supersedes an older one; failure just means no fog.
  useEffect(() => {
    const id = ++logsReq.current;
    const to = localDateString();
    const from = addDays(to, -90);
    (async () => {
      try {
        const rows = await data.listLogs(from, to, token);
        if (id !== logsReq.current) return;
        const map = {};
        (Array.isArray(rows) ? rows : []).forEach(r => { if (r && r.date) map[r.date] = r; });
        setMapLogs(map);
        logsReadyRef.current = true;
        setLogsReady(true);
      } catch (e) {
        if (id !== logsReq.current) return;
        if (logsReadyRef.current) return; // a failed refetch keeps the fog we already have
        setMapLogs({});
        setLogsReady(false);
      }
    })();
  }, [token, logsVersion, syncVersion, data]);
  useEffect(() => () => { logsReq.current++; }, []);

  // Luna celebrates for a few seconds after a log is saved.
  useEffect(() => {
    if (logsVersion === 0) return undefined;
    setJustLogged(true);
    const timer = setTimeout(() => setJustLogged(false), 3000);
    return () => clearTimeout(timer);
  }, [logsVersion]);

  // The API announces a 403 consent_required (e.g. consent withdrawn elsewhere): refresh our copy and ask again.
  useEffect(() => {
    const onConsentRequired = () => { reloadConsents(); setOverlay("ai-consent"); };
    window.addEventListener("luna:consent-required", onConsentRequired);
    return () => window.removeEventListener("luna:consent-required", onConsentRequired);
  }, [reloadConsents]);

  // The API announces a 403 plan_required (a stale status, or the plan ended): the provider refreshes the status;
  // the paywall opens once, returning to the AI screen that was open.
  useEffect(() => {
    const onPlanRequired = () => {
      if (!planPromptArmed.current) return;
      planPromptArmed.current = false;
      const current = overlayRef.current;
      gateSeq.current += 1;
      setAiWaiting(null);
      setPaywallTarget(current === "chat" || current === "analysis" ? current : "");
      setOverlay("paywall");
    };
    window.addEventListener("luna:plan-required", onPlanRequired);
    return () => window.removeEventListener("luna:plan-required", onPlanRequired);
  }, []);
  useEffect(() => () => { gateSeq.current += 1; }, []);

  const refreshProfileStatus = useCallback(async () => {
    if (!token) return;
    try {
      const userStatus = await data.getAuthStatus(token);
      setProfileIncomplete(!userStatus.has_completed_questionnaire);
    } catch (e) { /* keep the current banner state */ }
  }, [token, data]);

  useEffect(() => {
    const checkUserStatus = async () => {
      let seen = null;
      try {
        // Check onboarding status (keep localStorage for this since it's one-time)
        seen = window.localStorage.getItem(email ? `luna_onboarding_done_${email}` : "luna_onboarding_done");
        if (!seen) setShowIntro(true);
        
        // Check questionnaire status via API
        if (token) {
          const userStatus = await data.getAuthStatus(token); // offline: the cached answer when there is one
          setProfileIncomplete(!userStatus.has_completed_questionnaire);
        }
      } catch (error) {
        // The intro follows the "seen" flag above. A failure opens it only when nothing is known: not offline
        // (network error, nothing cached) and not for a returning user who has already seen it.
        if (!seen && !isNetworkError(error)) setShowIntro(true);
      }
    };
    
    checkUserStatus();
  }, [token, email, data]);

  if (consentError) {
    return (
      <div className="auth-wrap">
        <div className="auth-card">
          <Err msg={consentError} />
          <button className="btn btn-p btn-full" style={{ marginTop: "1rem" }} onClick={reloadConsents}>{t("Retry")}</button>
          <button className="btn btn-g btn-full" style={{ marginTop: ".5rem" }} onClick={onLogout}>{t("Sign out")}</button>
        </div>
      </div>
    );
  }
  if (!consents) {
    return <div style={{ height: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}><LoadingC text={t("Loading your privacy settings…")} /></div>;
  }
  if (!consents.terms_privacy || !consents.age_18_plus) {
    return (
      <RequiredConsentScreen
        onSubmit={async () => { await setConsent("age_18_plus", true); await setConsent("terms_privacy", true); }}
        onLogout={onLogout}
      />
    );
  }

  const openPaywall = (target, from = "") => { setPaywallTarget(target || ""); setPaywallFrom(from); setOverlay("paywall"); };

  // The existing AI-consent step, then the AI screen.
  const continueAi = target => {
    if (!target) { setOverlay(null); return; }
    if (consents.ai_processing) { setOverlay(target); return; }
    setPendingAi(target);
    setOverlay("ai-consent");
  };

  // The plan gate comes first: a free user (billing on, no active plan) cannot use AI, so the paywall shows before
  // the AI-consent step; once the server says the plan is active the consent step follows. Billing off or an active
  // plan: straight to the consent step / AI screen, as before.
  const openAi = target => {
    planPromptArmed.current = true;
    const now = billing.access();
    if (now === "open") { continueAi(target); return; }
    if (now === "paywall") { openPaywall(target); return; }
    const seq = ++gateSeq.current;
    setAiWaiting(target);
    billing.checkAccess().then(result => {
      if (seq !== gateSeq.current) return;
      setAiWaiting(null);
      if (result === "open") continueAi(target);
      else openPaywall(target);
    });
  };

  const sorted = [...periods].sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
  const avgCycle = sorted.length > 1 ? Math.round(sorted.slice(0, -1).reduce((s, p, i) => s + Math.abs((new Date(p.start_date) - new Date(sorted[i + 1].start_date)) / 86400000), 0) / (sorted.length - 1)) : 28;

  const today = new Date(); today.setHours(0, 0, 0, 0);
  let cycleDay = null, currentPhase = "unknown", daysToNext = null;
  if (sorted[0]) {
    const ref = new Date(sorted[0].start_date); ref.setHours(0, 0, 0, 0);
    const diff = Math.round((today - ref) / 86400000);
    cycleDay = (diff % avgCycle) + 1;
    currentPhase = getPhaseForCycleDay(cycleDay, avgCycle);
    const cycles = Math.ceil(diff / avgCycle);
    const nextDate = new Date(ref); nextDate.setDate(ref.getDate() + cycles * avgCycle);
    daysToNext = Math.round((nextDate - today) / 86400000);
    if (daysToNext < 0) daysToNext = avgCycle + daysToNext;
  }

  const ph = PHASES[currentPhase] || PHASES.unknown;
  const phText = phaseText(PHASES[currentPhase] ? currentPhase : "unknown");
  const profilePending = profileIncomplete && !bannerDismissed;

  return (
    <div data-playful={playfulMode} style={{ display: "flex", flexDirection: "column", height: "100vh", overflow: "hidden" }}>

      {/* TOP BAR */}
      <div className="topbar">
        <div className="tlogo">
          <span className="m">◐</span><span className="tlogo-word">Luna</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: ".5rem", minWidth: 0, flex: 1, justifyContent: "center" }}>
          {currentPhase !== "unknown" && (
            <div className="phase-pill" style={{ color: ph.color, background: ph.bg, borderColor: ph.border }}>
              <span aria-hidden="true" style={{ flexShrink: 0 }}>{ph.icon}</span>
              <span className="phase-pill-lbl">{phText.territory}</span>
            </div>
          )}
        </div>
        <div className="avatar-wrap">
          <button className="avatar-btn" aria-label={t("Open profile")} aria-describedby={profilePending ? "avatar-hint" : undefined} onClick={() => setOverlay("profile")} style={{ background: `linear-gradient(135deg,${ph.color},#7C66C0)` }}>{email[0]?.toUpperCase()}</button>
          {profilePending && <><span className="avatar-dot" aria-hidden="true" /><span id="avatar-hint" className="vh">{t("Profile incomplete")}</span></>}
        </div>
      </div>

      {/* JOURNEY MAP */}
      {loading ? (
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <LoadingC text={t("Loading your journey…")} />
        </div>
      ) : (
        <JourneyMap periods={periods} avgCycle={avgCycle} selectedInfo={selectedInfo}
          onSelectMarker={(day, x) => setSelectedInfo({ day, x })}
          onDismiss={() => setSelectedInfo(null)}
          token={token} onPeriodDeleted={() => { setSelectedInfo(null); loadPeriods(); }}
          onLogPeriod={() => setOverlay("log")}
          logs={mapLogs} logsReady={logsReady} onOpenDay={setDayDate} justLogged={justLogged} playfulMode={playfulMode}
        />
      )}

      {!loading && !consentError && (
        <TodayCard token={token} logs={mapLogs} logsReady={logsReady}
          onSaved={() => setLogsVersion(v => v + 1)} onAddDetails={() => setDayDate(localDateString())}
          cycleDay={cycleDay} daysToNext={daysToNext} avgCycle={avgCycle} periodsCount={periods.length}
          phaseName={phText.name} phaseColor={ph.color}
          profilePrompt={profilePending ? {
            onStart: () => { setForceQuestionnaire(true); setOverlay("profile"); },
            onLater: () => { try { window.sessionStorage.setItem("luna_profile_banner_dismissed", "1"); } catch (e) { /* ignore */ } setBannerDismissed(true); },
          } : null} />
      )}

      {/* BOTTOM DOCK */}
      <div className="dock">
        <button className="dk on" aria-current="page"><span className="di"><DockIcon name="journey" active size={24} /></span><span className="dl">{t("Journey")}</span></button>
        <button className="dk" onClick={() => setOverlay("calendar")}><span className="di"><DockIcon name="calendar" size={24} /></span><span className="dl vh">{t("Calendar")}</span></button>
        <button className="dk" aria-busy={aiWaiting === "analysis" || undefined} onClick={() => openAi("analysis")}><span className="di"><DockIcon name="insights" size={24} /></span><span className="dl vh">{t("Insights")}</span></button>
        <button className="dk" aria-busy={aiWaiting === "chat" || undefined} onClick={() => openAi("chat")}><span className="di"><DockIcon name="chat" size={24} /></span><span className="dl vh">{t("Chat")}</span></button>
        <button className="dk" ref={profileTabRef} onClick={() => setOverlay("profile")}><span className="di"><DockIcon name="profile" size={24} /></span><span className="dl vh">{t("Profile")}</span></button>
      </div>

      {/* OVERLAYS */}
      {overlay === "log" && <LogModal token={token} onClose={() => setOverlay(null)} onSave={() => { setOverlay(null); loadPeriods(); setLogsVersion(v => v + 1); }} />}
      {overlay === "calendar" && <CalendarScreen token={token} periods={periods} logsVersion={logsVersion} syncVersion={syncVersion} onClose={() => setOverlay(null)} onOpenDay={setDayDate} />}
      {dayDate && <DaySheet token={token} date={dayDate} syncVersion={syncVersion} onClose={() => setDayDate(null)} onSaved={() => setLogsVersion(v => v + 1)} />}
      {overlay === "chat" && <ChatDrawer token={token} onClose={() => setOverlay(null)} />}
      {overlay === "analysis" && <AnalysisDrawer token={token} onClose={() => setOverlay(null)} />}
      {overlay === "profile" && <ProfileDrawer token={token} email={email} onClose={() => { setOverlay(null); setForceQuestionnaire(false); refreshProfileStatus(); }} onLogout={onLogout} consents={consents} onSetConsent={setConsent} reminderPrefs={reminderPrefs} onReminderPrefsChange={next => setReminderPrefs(savePrefs(next))} appearance={appearance} onAppearanceChange={setAppearanceState} initialView={forceQuestionnaire ? "questionnaire" : "main"} onOpenPlan={() => { setForceQuestionnaire(false); openPaywall("", "profile"); }} />}
      {overlay === "ai-consent" && (
        <AiConsentModal
          onClose={() => { setOverlay(null); setPendingAi(null); }}
          onGrant={async () => { await setConsent("ai_processing", true); setOverlay(pendingAi); setPendingAi(null); }}
        />
      )}
      {overlay === "paywall" && (
        <Paywall
          onClose={() => setOverlay(null)}
          onUnlocked={() => continueAi(paywallTarget)}
          returnFocus={paywallFrom === "profile" ? () => profileTabRef.current : undefined}
        />
      )}
      {showIntro && <Onboarding email={email} onClose={() => setShowIntro(false)} />}
    </div>
  );
}

// ─── SIGN-OUT CONFIRM ───────────────────────────────────────────────────────────
const UNKNOWN_UNSYNCED = -1; // the pending count couldn't be read: ask anyway, without a number

function SignOutConfirm({ count, onStay, onConfirm }) {
  useLanguage();
  const tall = { minHeight: 44 };
  const body = count === UNKNOWN_UNSYNCED
    // i18n-note: shown when the app couldn't count the changes waiting to sync; please check it reads as a question
    ? t("Some changes may not have synced. Sign out anyway?")
    // i18n-note: "sync" is kept as सिंक (common loanword on Android); unsure whether a Hindi verb reads better
    : tn(count, "{count} change hasn't synced yet and will be lost if you sign out.", "{count} changes haven't synced yet and will be lost if you sign out.");
  return (
    <Modal title={t("Sign out?")} onClose={onStay}
      footer={<><button className="btn btn-g" style={tall} onClick={onStay}>{t("Stay signed in")}</button><button className="btn btn-p" style={tall} onClick={onConfirm}>{t("Sign out anyway")}</button></>}>
      <p style={{ fontSize: ".85rem", lineHeight: 1.6, color: "var(--muted)" }}>
        {body}
      </p>
    </Modal>
  );
}

// ─── ROOT ─────────────────────────────────────────────────────────────────────
export default function App() {
  injectStyles();
  injectPlayfulStyles();
  const [token, setToken] = useState(null);
  const [email, setEmail] = useState("");
  const [showAuth, setShowAuth] = useState(false);
  const [authMode, setAuthMode] = useState("login");
  // The active session's offline facade ({ pendingSummary, wipe }), registered by JourneyApp's provider.
  const offlineRef = useRef(null);
  const registerOffline = useCallback(api => {
    offlineRef.current = api;
    return () => { if (offlineRef.current === api) offlineRef.current = null; };
  }, []);
  const [unsynced, setUnsynced] = useState(0); // 0: no confirm; >0: count; UNKNOWN_UNSYNCED: count unreadable
  const signingOut = useRef(false);

  // Restore the stored session (localStorage on web, Keystore cache on native) on mount
  useEffect(() => {
    const storedToken = getAccessToken();
    const storedEmail = getEmail();
    if (storedToken && storedEmail) {
      setToken(storedToken);
      setEmail(storedEmail);
    }
  }, []);

  // api.js refreshes tokens silently (req() always sends the newest stored token, so React state
  // is deliberately left alone); bounce to login only if the session dies.
  useEffect(() => {
    const onExpired = () => {
      // Keeps the offline cache and queue; only a confirm left open is dropped so it can't reappear after re-login.
      setUnsynced(0);
      signingOut.current = false;
      teardownReminders();
      setToken(null);
      setEmail("");
      setAuthMode("login");
      setShowAuth(true);
    };
    window.addEventListener("luna:session-expired", onExpired);
    return () => {
      window.removeEventListener("luna:session-expired", onExpired);
    };
  }, []);

  // Check if user is accessing auth routes directly
  useEffect(() => {
    const path = window.location.pathname;
    if (path.includes('/auth') || path.includes('/login') || path.includes('/register')) {
      // Extract mode from URL
      if (path.includes('/register')) {
        setAuthMode('register');
      } else {
        setAuthMode('login');
      }
      setShowAuth(true);
    }
  }, []);

  const handleLogin = (accessToken, refreshToken, userEmail) => {
    setToken(accessToken);
    setEmail(userEmail);
    setSession({ accessToken, refreshToken, email: userEmail });
    setShowAuth(false);
    
    // Redirect to app after successful login
    window.history.pushState({}, '', '/app');
  };

  const handleLogout = () => {
    teardownReminders();
    setToken(null);
    setEmail("");
    // Only the session and the offline data go; other luna_* preferences intentionally survive a manual sign-out.
    clearSession();
    
    // Redirect to login page after logout
    window.history.pushState({}, '', '/login');
  };

  // Manual sign-out wipes the offline cache and queue (session expiry does not), so it asks first when changes
  // haven't synced yet.
  const wipeAndLogout = async () => {
    if (signingOut.current) return; // a second tap while the first is wiping
    setUnsynced(0);
    signingOut.current = true;
    try {
      const offline = offlineRef.current;
      if (offline) await offline.wipe();
    } catch (e) {
      clearOfflineData(); // sign out regardless, and still drop the encrypted cache and vault key
    } finally {
      signingOut.current = false;
      handleLogout();
    }
  };

  const requestLogout = async () => {
    if (signingOut.current) return;
    signingOut.current = true;
    let count = 0;
    try {
      const offline = offlineRef.current;
      count = offline ? (await offline.pendingSummary()).count : 0;
    } catch (e) { count = UNKNOWN_UNSYNCED; } // unknown: never sign out (and lose changes) without asking
    signingOut.current = false;
    if (count > 0 || count === UNKNOWN_UNSYNCED) { setUnsynced(count); return; }
    await wipeAndLogout();
  };

  const handleShowAuth = (mode = "login") => {
    setAuthMode(mode);
    setShowAuth(true);
  };

  if (showAuth) {
    return <AuthScreen onLogin={handleLogin} initialMode={authMode} />;
  }

  if (!token) {
    return <LandingPage onShowAuth={handleShowAuth} />;
  }

  return (
    <>
      <JourneyApp token={token} email={email} onLogout={requestLogout} onOfflineRegister={registerOffline} />
      {unsynced !== 0 && <SignOutConfirm count={unsynced} onStay={() => setUnsynced(0)} onConfirm={wipeAndLogout} />}
    </>
  );
}

export { injectStyles, AuthScreen, JourneyApp, JourneyMap, ChatDrawer, LogModal, AnalysisDrawer };
