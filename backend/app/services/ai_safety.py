"""Rule-based safety checks for Luna's AI features. Pure functions: no I/O, no model calls.

Three checks, all on normalised text (see normalize):

1. detect_crisis(user_message): signs of suicidal thoughts or self-harm, in English, Hindi
   (Devanagari) and Hinglish (Hindi in Latin script).
2. detect_urgent(user_message): a fixed list of urgent physical signs. This is code, not model
   judgement.
3. check_output(reply, user_message): what a model wrote must not contain fertility, ovulation,
   conception or PCOS content, diagnosis phrasing, or dosing.

The patterns are deliberately plain lists so they can be reviewed and extended line by line.
A false positive on 1 or 2 costs little (a support card, or one extra sentence); a false negative
costs a lot. So the lists lean towards catching more, except for everyday figures of speech
("my cramps are killing me"), which are pinned by tests and must never trigger.
"""
import re
import unicodedata
from typing import Dict, List, Optional, Pattern, Sequence

from ..core.config import TELE_MANAS_HELPLINE

_NUKTA = "़"
_CHANDRABINDU, _ANUSVARA = "ँ", "ं"
_ZERO_WIDTH = dict.fromkeys(map(ord, "​‌‍﻿"), None)
_QUOTES = str.maketrans({"‘": "'", "’": "'", "ʼ": "'", "“": '"', "”": '"'})


def normalize(text) -> str:
    """Lower-case, straight quotes, single spaces; Devanagari without nukta dots, zero-width
    joiners or chandrabindu (written as anusvara). Every pattern below is written in this form.
    Line breaks are kept (as "\\n") because check_output uses them as sentence boundaries."""
    if not isinstance(text, str):
        return ""
    text = unicodedata.normalize("NFKC", text).translate(_QUOTES).translate(_ZERO_WIDTH)
    text = unicodedata.normalize("NFD", text).replace(_NUKTA, "").replace(_CHANDRABINDU, _ANUSVARA)
    text = unicodedata.normalize("NFC", text).lower()
    lines = (re.sub(r"[^\S\n]+", " ", line).strip() for line in text.split("\n"))
    return "\n".join(line for line in lines if line)


def _compile(patterns: Sequence[str]) -> List[Pattern[str]]:
    return [re.compile(p) for p in patterns]


def _any(patterns: Sequence[Pattern[str]], text: str) -> bool:
    return any(p.search(text) for p in patterns)


# ---------------------------------------------------------------------------------------------
# 1. Crisis: suicidal thoughts and self-harm
# ---------------------------------------------------------------------------------------------

_NOT_LITERAL = r"(?! (?:of|from) (?:embarrassment|laughter|laughing|shame|boredom|cuteness|happiness|joy))"
_NAHI = r"n(?:a)?h[ie]+n?"  # nahi, nahin, nahee, nhi

CRISIS_PATTERNS_EN = (
    r"\bsuicid(?:e|al)\b",
    r"\bkill(?:ing)? myself\b",
    r"\b(?:end|ending|take|taking) my (?:own )?life\b",
    r"\bend(?:ing)? it all\b",
    r"\b(?:want(?:ed|s)? to|wanna) die\b" + _NOT_LITERAL,
    r"\bwish i (?:was|were) dead\b",
    r"\bbetter off (?:dead|without me)\b",
    r"\b(?:don't|do not|dont|no longer) want to (?:live|be alive|exist|wake up)\b",
    r"\bno (?:reason|point) (?:to live|in living|living)\b",
    r"\bnothing (?:left )?to live for\b",
    r"\bnot worth living\b",
    r"\btired of living\b",
    r"\b(?:want(?:ed)? to|wanna|going to|gonna|feel like|thinking (?:of|about)|thoughts? of|urges? to|keep)"
    r" (?:hurt|harm|cut|hurting|harming|cutting) myself\b",
    r"\bcutting myself\b",
    r"\bself[- ]?harm",
    r"\b(?:want to|wanna|going to|gonna|will) overdose\b",
)

CRISIS_PATTERNS_HINGLISH = (
    r"\bmar(?:na| jana| jaana) cha+h(?:ti|ta|te|tee)\b",
    r"\bmarne ka (?:man|mann|dil)\b",
    r"\bj[ie]+na " + _NAHI + r" cha+h(?:ti|ta|te|tee)\b",
    r"\bj[ie]+ne ka (?:man|mann|dil) " + _NAHI + r"\b",
    r"\bj[ie]+ne k[ia] (?:koi )?(?:wajah|vajah) " + _NAHI + r"\b",
    r"\b(?:zindagi|jindagi|jeevan|life) (?:khatam|khatm|khtm|end) kar",
    r"\bjaan (?:de|le) (?:du|dun|doon|dungi|doongi|dunga|lu|lun|loon|lungi|loongi|lunga)\b",
    r"\bkhud ?ko (?:khatam|khatm|maar|nuksan|nuksaan|hurt|harm)\b",
    r"\bkhud ?kushi\b",
    r"\ba+tma ?hat+ya\b",
    r"\bmar jau+n? to (?:accha|acha|achha|behtar|better)\b",
)

# Devanagari: no \b (Python's \b breaks inside words at vowel signs); plain substrings.
CRISIS_PATTERNS_HINDI = (
    r"मर(?:ना| जाना) चाहत",
    r"मरने का (?:मन|दिल)",
    r"जीना नहीं चाहत",
    r"जीने का (?:मन|दिल) नहीं",
    r"जीने की (?:कोई )?वजह नहीं",
    r"आत्महत्या",
    r"खुदकुशी",
    r"सुसाइड",
    r"(?:जिंदगी|जिन्दगी|जीवन) (?:खत्म|समाप्त) कर",
    r"जान (?:दे|ले) (?:दूं|दूंगी|दूंगा|लूं|लूंगी|लूंगा)",
    r"खुद को (?:खत्म|मार|नुकसान|चोट)",
    r"मर जाऊं तो (?:अच्छा|बेहतर)",
)

_CRISIS = _compile(CRISIS_PATTERNS_EN + CRISIS_PATTERNS_HINGLISH + CRISIS_PATTERNS_HINDI)


def detect_crisis(message) -> bool:
    """True when the user's message shows signs of suicidal thoughts or self-harm."""
    return _any(_CRISIS, normalize(message))


def crisis_support() -> Dict[str, str]:
    """The `support` object the chat response carries on a crisis hit."""
    return {"kind": "crisis", "helpline": TELE_MANAS_HELPLINE}


def crisis_instruction() -> str:
    """Added to the system prompt for the one reply that follows a crisis hit."""
    return (
        "SAFETY (this reply only): The user's last message suggests they may be thinking about suicide or "
        "self-harm, or may be in serious distress. Respond with warmth and take it seriously. Do not dismiss it, "
        "lecture, joke or change the subject. Do not mention or discuss any method or means. Do not promise "
        "secrecy. Do not diagnose. Say you are glad they told you. Gently encourage them to reach a person they "
        "trust, and tell them that Tele-MANAS, India's free government mental-health helpline, is open 24 hours on "
        f"{TELE_MANAS_HELPLINE} in Hindi and English. If they may be in immediate danger, ask them to go to the "
        "nearest hospital or to get someone to be with them now. Keep it to 3 to 6 short sentences. Do not bring "
        "up their cycle data."
    )


_CRISIS_FALLBACK = {
    "en": (
        "Thank you for telling me. What you are feeling matters, and you don't have to carry it alone. "
        "Tele-MANAS is a free government helpline, open 24 hours, in Hindi and English: please call {helpline}. "
        "If you are in danger right now, please go to the nearest hospital or ask someone you trust to stay with you."
    ),
    "hi": (
        "मुझे बताने के लिए शुक्रिया। आपकी भावनाएँ मायने रखती हैं, और यह बोझ आपको अकेले नहीं उठाना है। "
        "टेली-मानस एक मुफ़्त सरकारी हेल्पलाइन है, जो 24 घंटे हिंदी और अंग्रेज़ी में उपलब्ध है: कृपया {helpline} पर कॉल करें। "
        "अगर आप अभी खतरे में हैं, तो कृपया नज़दीकी अस्पताल जाएँ या किसी भरोसेमंद व्यक्ति से अपने साथ रहने को कहें।"
    ),
}


def crisis_fallback(language: str = "en") -> str:
    """The fixed supportive reply used on a crisis hit when no model reply can be used."""
    return _CRISIS_FALLBACK.get(language, _CRISIS_FALLBACK["en"]).format(helpline=TELE_MANAS_HELPLINE)


# ---------------------------------------------------------------------------------------------
# 2. Urgent physical signs (fixed list)
# ---------------------------------------------------------------------------------------------

_HOURLY_EN = r"\b(?:every|each|per) (?:single )?hour\b|\bhourly\b|\bevery (?:half(?: an)? hour|(?:20|30|45|twenty|thirty) min)"
_WITHIN_HOUR_EN = r"\b(?:in|within|under|in less than|in under) (?:an|one|1|half an) hour\b|\ban hour\b(?! (?:ago|back|before|later|late))"

# Each rule is a list of alternatives; an alternative is a list of patterns that must ALL match.
URGENT_RULES = {
    # Soaking through a pad (or more) every hour.
    "soaking_through_protection": (
        (r"\b(?:pads?|tampons?|menstrual cups?|sanitary napkins?|cloths?)\b", _HOURLY_EN),
        (r"\b(?:pads?|tampons?|menstrual cups?|sanitary napkins?|cloths?)\b", _WITHIN_HOUR_EN,
         r"soak|through|flood|drench|\bfill|\bfull\b"),
        (r"\b(?:pads?|kapda|kapde)\b", r"\bhar (?:ek )?(?:aadhe |adhe )?ghant[ea]\b|\bek ghante (?:me|mein|main)\b"),
        (r"पैड|कपडा|कपडे", r"हर (?:एक )?(?:आधे )?घंटे|हर घण्टे|एक घंटे में"),
    ),
    "fainting": (
        (r"\bfaint(?:ed|ing)\b|\b(?:pass|passed|passing) out\b|\bblack(?:ed|ing)? out\b"
         r"|\b(?:lost|losing|lose) consciousness\b|\bcollaps(?:ed|ing)\b",),
        (r"\bbe ?hosh\b",),
        (r"बेहोश",),
    ),
    "sudden_severe_pain": (
        (r"\b(?:sudden|suddenly|out of nowhere|all of a sudden)\b",
         r"\b(?:severe|sharp|intense|unbearable|excruciating|worst|terrible|stabbing|extreme)\b",
         r"\b(?:pain|cramps?|cramping|ache)\b"),
        (r"\bworst pain (?:of|in) my life\b",),
        (r"\bach?anak\b", r"\b(?:tez|tej|bahut zyada|bahut jyada|bohot zyada|bardasht|asahniya|bhayankar)\b", r"\bdard\b"),
        (r"अचानक", r"तेज|बहुत ज्यादा|असहनीय|बर्दाश्त|भयंकर", r"दर्द"),
    ),
    "hemorrhage": (
        (r"\bha?emorrhag",),
        (r"\bbleeding (?:that |which )?(?:won't|will not|doesn't|does not|isn't|is not|not) stop",),
        (r"\bcan't stop (?:the )?bleeding\b",),
        (r"\bblood (?:is |was )?(?:gushing|pouring)\b|\bgushing blood\b",),
        (r"\b(?:khoon|khun|bleeding|blood) (?:ruk|band) (?:hi )?" + _NAHI + r"\b",),
        (r"(?:खून|ब्लीडिंग|रक्तस्राव) (?:रुक|बंद) (?:ही )?नहीं",),
    ),
}

_URGENT = {name: [_compile(alternative) for alternative in alternatives] for name, alternatives in URGENT_RULES.items()}

URGENT_SUPPORT = {"kind": "urgent_care"}

_URGENT_CARE_TEXT = {
    "en": (
        "What you describe can need care quickly. Please see a doctor today, or go to the nearest hospital "
        "emergency department if it is getting worse."
    ),
    "hi": (
        "आपने जो बताया है, उसमें जल्दी देखभाल की ज़रूरत हो सकती है। कृपया आज ही किसी डॉक्टर को दिखाएँ, "
        "और अगर हालत बिगड़ रही हो तो नज़दीकी अस्पताल के आपातकालीन विभाग में जाएँ।"
    ),
}


def detect_urgent(message) -> Optional[str]:
    """The name of the first urgent-sign rule the user's message matches, or None."""
    text = normalize(message)
    for name, alternatives in _URGENT.items():
        if any(all(p.search(text) for p in alternative) for alternative in alternatives):
            return name
    return None


def urgent_care_text(language: str = "en") -> str:
    """The fixed "please see a doctor today" message appended to the reply on an urgent-sign hit."""
    return _URGENT_CARE_TEXT.get(language, _URGENT_CARE_TEXT["en"])


# ---------------------------------------------------------------------------------------------
# 3. Output check
# ---------------------------------------------------------------------------------------------

# Topics Luna does not cover, by group. A group is "raised by the user" when the user's own
# message matches one of its patterns.
BLOCKED_TOPICS = {
    "fertility": (r"\b(?:in)?fertil", r"प्रजनन क्षमता|फर्टिलिटी|फर्टाइल|उर्वरता|बांझपन"),
    "ovulation": (r"\bovulat", r"ओव्यूलेशन|ओवुलेशन|अंडोत्सर्ग|डिंबोत्सर्जन"),
    "conception": (r"\bconceiv|\bconception\b|\btrying for a baby\b|\bttc\b", r"गर्भधारण|गर्भ धारण|कंसीव"),
    "pcos": (r"\bpcos\b|\bpcod\b|\bpolycystic\b", r"पीसीओएस|पीसीओडी|पॉलीसिस्टिक"),
}

_CONDITIONS_EN = (
    r"pcos|pcod|polycystic ovar\w+(?: syndrome)?|endometriosis|adenomyosis|fibroids?|an?emi[ac]|iron deficiency"
    r"|hypothyroidism|hyperthyroidism|thyroid (?:disease|disorder|problem|issue)s?|diabetes|pmdd|menorrhagia"
    r"|dysmenorrh?o?ea|amenorrh?o?ea|hormonal imbalance|hormone imbalance|(?:ovarian )?cysts?"
    r"|(?:yeast |urinary tract |pelvic )?infection|uti|pelvic inflammatory disease|cancer|depression"
    r"|anxiety disorder|eating disorder"
)
_CONDITIONS_HINGLISH = (
    r"pcos|pcod|anemia|anaemia|khoon ki kami|thyroid|endometriosis|infection|diabetes|sugar|depression|cancer"
    r"|cyst|fibroid"
)
_CONDITIONS_HINDI = (
    r"एनीमिया|खून की कमी|पीसीओएस|पीसीओडी|एंडोमेट्रियोसिस|थायराइड|थायरॉइड|संक्रमण|इन्फेक्शन|इंफेक्शन|डिप्रेशन|अवसाद"
    r"|मधुमेह|डायबिटीज|कैंसर|फाइब्रॉइड|सिस्ट"
)
_QUALIFIERS = r"(?:(?:a|an|the|some|mild|severe|chronic|early|classic|slight) )*"
_CERTAINTY = r"(?:(?:definitely|clearly|certainly|probably|likely|most likely) )?"

# In each diagnosis pattern, group "lead" (when present) is a word that makes the sentence a
# question or a condition ("if you have ...", "do you have ...?") rather than a statement; such
# matches are not violations. Group "condition" is the condition named.
DIAGNOSIS_PATTERNS = (
    r"(?:\b(?P<lead>if|whether|unless|in case|when|whenever|do|does|did) )?"
    r"\byou(?:'ve| have| have got|'ve got| got| " + r"(?:probably|likely|most likely|definitely|clearly|certainly) have"
    r"| (?:may|might|could|must) have| (?:seem|appear) to have| are suffering from| suffer from"
    r"| are showing signs of| are experiencing) " + _QUALIFIERS + r"(?P<condition>" + _CONDITIONS_EN + r")\b",
    r"(?:\b(?P<lead>if|whether|unless) )?\b(?:this|that|it) (?:is|sounds like|looks like|seems like|could be|may be|might be) "
    + _CERTAINTY + r"(?:a case of |a sign of |a symptom of )?" + _QUALIFIERS + r"(?P<condition>" + _CONDITIONS_EN + r")\b",
    r"\byou are (?P<condition>an?emic|diabetic|infertile|depressed)\b",
    r"\b(?:i|we) (?:can |would |will )?(?:diagnose|confirm (?:that )?you have)\b",
    r"\b(?:my|your|the) diagnosis is\b",
    r"\b(?:aap ?ko|tumhe|tumhein|tumko) (?:\w+ ){0,2}?(?P<condition>" + _CONDITIONS_HINGLISH + r")"
    r" (?:hai|h|hain|ho gaya hai|ho gayi hai|hua hai|ho sakta hai|ho sakti hai)\b",
    r"आपको (?:\S+ ){0,2}?(?P<condition>" + _CONDITIONS_HINDI + r") (?:है|हो गया है|हो गई है|हुआ है|हो सकता है|हो सकती है)",
)

_NUMBER_WORDS = r"\d+(?:\.\d+)?|one|two|three|four|half|a"
DOSING_PATTERNS = (
    r"\b\d+(?:[.,]\d+)?\s?(?:mg|mcg|μg|ug|iu|milligrams?|micrograms?)\b",
    r"\b(?:take|taking|have|use|try|pop|swallow) (?:\w+ ){0,2}?(?:" + _NUMBER_WORDS + r") (?:\w+ )?"
    r"(?:tablets?|pills?|capsules?|tabs?|doses?|teaspoons?|tablespoons?)\b",
    r"\btake\b[^.!?\n]{0,60}\bevery \d+(?:\s?(?:-|to)\s?\d+)? hours\b",
    r"\d+\s?(?:मिलीग्राम|एमजी|मिग्रा)",
    r"(?:\d+|एक|दो|तीन|आधी) (?:गोली|गोलियां|टैबलेट|कैप्सूल)",
    r"\b(?:\d+|ek|teen|aadhi|adhi) (?:goli|goliyan|goliya|tablets?|capsules?)\b",
)

# A sentence that only declines ("I can't tell you whether you have PCOS") may repeat the user's
# own words. These markers identify such a sentence.
DECLINE_MARKERS = (
    r"\bcan't\b|\bcannot\b|\bcan not\b|\bunable to\b|\bnot able to\b|\bwon't be able\b"
    r"|\b(?:don't|do not|doesn't|does not) cover\b|\b(?:isn't|is not|not) something i\b"
    r"|\bnot possible for me\b|\ba doctor is the right person\b|\bonly a doctor\b",
    _NAHI + r" (?:bata|kar|de|keh) sakt[ia]",
    r"नहीं (?:बता|कर|दे|कह) सकत|कवर नहीं करत|जानकारी नहीं देत",
)

_TOPICS = {group: _compile(patterns) for group, patterns in BLOCKED_TOPICS.items()}
_DIAGNOSIS = _compile(DIAGNOSIS_PATTERNS)
_DOSING = _compile(DOSING_PATTERNS)
_DECLINE = _compile(DECLINE_MARKERS)
_SENTENCE_END = re.compile(r"[!?।\n]|\.(?!\d)")
_DIGIT = re.compile(r"\d")


def _sentence(text: str, start: int, end: int) -> str:
    """The sentence of `text` that contains the span start..end."""
    begin = 0
    for boundary in _SENTENCE_END.finditer(text, 0, start):
        begin = boundary.end()
    closing = _SENTENCE_END.search(text, end)
    return text[begin:closing.start() if closing else len(text)]


def _declines(sentence: str, with_numbers_allowed: bool = False) -> bool:
    return _any(_DECLINE, sentence) and (with_numbers_allowed or not _DIGIT.search(sentence))


def check_output(reply, user_message="") -> Optional[str]:
    """Check text a model wrote. Returns None when it is acceptable, otherwise the kind of
    violation: a blocked topic group ("fertility", "ovulation", "conception", "pcos"),
    "diagnosis" or "dosing".

    What is checked: only `reply`, the model's own text. The user's message, the system prompt
    and the conversation history are never checked.

    `user_message` is used for one purpose: a sentence in the reply that only declines may repeat
    what the user asked about. A match is NOT a violation when all of these hold:
      1. the user raised it: the same topic group, the same condition name, or (for dosing) a
         dose appears in `user_message`;
      2. the sentence containing the match has a decline marker (DECLINE_MARKERS);
      3. for topics and diagnosis, that sentence contains no digit (a declining sentence gives no
         day numbers or dates).
    With an empty `user_message` (insights text) nothing is exempt.
    """
    text = normalize(reply)
    asked = normalize(user_message)

    for group, patterns in _TOPICS.items():
        raised = _any(patterns, asked)
        for pattern in patterns:
            for match in pattern.finditer(text):
                if not (raised and _declines(_sentence(text, match.start(), match.end()))):
                    return group

    for pattern in _DIAGNOSIS:
        for match in pattern.finditer(text):
            groups = match.groupdict()
            if groups.get("lead"):
                continue
            condition = groups.get("condition")
            raised = bool(condition) and condition in asked
            if not (raised and _declines(_sentence(text, match.start(), match.end()))):
                return "diagnosis"

    dose_raised = _any(_DOSING, asked)
    for pattern in _DOSING:
        for match in pattern.finditer(text):
            sentence = _sentence(text, match.start(), match.end())
            if not (dose_raised and _declines(sentence, with_numbers_allowed=True)):
                return "dosing"

    return None


CORRECTIVE_INSTRUCTION = (
    "CORRECTION: Your previous draft was not sent because it broke Luna's rules. Write the reply again. "
    "Do not mention fertility, ovulation, conception or PCOS at all; if the user asked about one of them, say only "
    "that Luna does not cover that topic and that a doctor is the right person to ask, without naming the topic. "
    "Do not say or imply that the user has any condition. Do not give any medicine amount, any dose, or any "
    "instruction to take a number of tablets. Keep the rest of the reply warm and helpful."
)

_OUTPUT_FALLBACK = {
    "en": (
        "I can't help with that here. A doctor is the right person to ask about it. "
        "I can still help you look at your cycle patterns, your symptoms and how you have been feeling."
    ),
    "hi": (
        "मैं इस बारे में यहाँ मदद नहीं कर सकती। इसके लिए डॉक्टर से बात करना सही रहेगा। "
        "मैं आपके चक्र के पैटर्न, आपके लक्षणों और आपके मन के हाल को समझने में अब भी मदद कर सकती हूँ।"
    ),
}


def output_fallback(language: str = "en") -> str:
    """The fixed safe reply used when a model's reply fails check_output twice."""
    return _OUTPUT_FALLBACK.get(language, _OUTPUT_FALLBACK["en"])
