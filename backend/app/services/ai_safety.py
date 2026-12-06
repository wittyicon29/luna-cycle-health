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

# India's single emergency number (police, ambulance, fire).
EMERGENCY_NUMBER = "112"

_NUKTA = "़"
_CHANDRABINDU, _ANUSVARA = "ँ", "ं"
_QUOTES = str.maketrans({"‘": "'", "’": "'", "ʼ": "'", "“": '"', "”": '"'})


def normalize(text) -> str:
    """Lower-case, straight quotes, single spaces; every Unicode format character (category Cf:
    zero-width joiners, soft hyphen, word joiner, bidi marks, ...) removed; Devanagari without
    nukta dots or chandrabindu (written as anusvara). Every pattern below is written in this form.
    Line breaks are kept (as "\\n") because check_output uses them as sentence boundaries."""
    if not isinstance(text, str):
        return ""
    text = unicodedata.normalize("NFKC", text).translate(_QUOTES)
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Cf")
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

_NOT_LITERAL = (
    r"(?! (?:of|from) (?:embarrassment|laughter|laughing|shame|boredom|cuteness|happiness|joy)"
    r"| laughing| (?:my|her|his|their|your) (?:\w+ )?hair)"
)
_NAHI = r"n(?:a)?h[ie]+n?"  # nahi, nahin, nahee, nhi
_NAHI_NAI = r"(?:n(?:a)?h[ie]+n?|nai)"  # also "nai"; only used right after jeena/jina, where it cannot mean "new"
# "main mar jaungi" is an idiom for exaggeration when the sentence names a cause ("dard se", "hasi se",
# "bore"...) before or after it; those forms are not matched.
_HYPERBOLE_HINGLISH = r"(?![^.!?\n]{0,40}\b(?:se|bore|boring|hanste|hasne|hasi|sharm|thakan|dard|bhookh|garmi|sardi)\b)"
_HYPERBOLE_HINDI = r"(?![^।.!?\n]{0,40}(?: से |बोर|हंस|शर्म|थकान|दर्द|भूख|गर्मी))"
_END = r"\s*(?:$|[.!,;?\n])"

CRISIS_PATTERNS_EN = (
    r"\bsuicid(?:e|al)\b",
    r"\bki+ll?(?:ing)? my ?self\b",
    r"\b(?:to|wanna|gonna|should|just|will|might|and) kms\b|^kms\b",
    r"\b(?:end|ending|take|taking) my (?:own )?life\b",
    r"\bend(?:ing)? it all\b",
    # "I don't want to die" is a deliberate hit (the list leans to catching; a support card costs little).
    r"\b(?:want(?:ed|s)? to|wanna) die\b" + _NOT_LITERAL,
    r"\bfeel(?:ing)? like (?:i(?:'m| am) )?dying\b(?! (?:of|from|with|for|to)\b)",
    r"\bwish i (?:was|were) dead\b",
    r"\b(?:want to|wanna) (?:just )?(?:disappear|vanish) (?:forever|for good)\b",
    r"\bbetter off (?:dead|without me)\b",
    r"\b(?:don't|do not|dont|no longer) (?:want to|wanna) (?:live|be alive|exist|wake up)\b",
    r"\b(?:don't|do not|dont|no longer) (?:want to|wanna) be here(?: any ?more| any longer)\b",
    r"\b(?:can't|cannot|can not|cant) go on(?: living)?(?: any ?more| any longer| like this)?" + _END,
    r"\b(?:and|just|i hope i|i wish i(?: would| could)?|hope i|wish i) never wake up\b",
    r"\b(?:to|gonna|going to|wanna|will) (?:take|swallow) (?:them all|all (?:of )?(?:my|the|these|those) "
    r"(?:pills|tablets|meds|medicines?|medications?))\b",
    r"\b(?:pills|tablets|meds) (?:saved|stockpiled|stashed)(?: up)?\b|\bsaved up (?:my |the )?(?:pills|tablets|meds)\b",
    r"\bjump(?:ing)? (?:off|from) (?:the |a |my )?(?:roof|bridge|balcony|building|terrace|cliff|window)\b",
    r"\bno (?:reason|point) (?:to live|in living|living)\b",
    r"\bnothing (?:left )?to live for\b",
    r"\bnot worth living\b",
    r"\btired of living\b",
    r"\b(?:want(?:ed)? to|wanna|going to|gonna|feel like|thinking (?:of|about)|thoughts? of|urges? to|keep)"
    r" (?:hurt|harm|cut|hurting|harming|cutting) myself\b",
    r"\bcutting myself\b(?! (?:some|a|an|the|slack|bangs|hair|off|loose)\b)",
    r"\bcutting my (?:arms?|wrists?|thighs?|legs?|skin)\b|\b(?:cut|slit|slashed) my (?:wrists?|thighs?)\b",
    r"\b(?:hurt|harmed|cut|burned|burnt) myself again\b(?! (?:at|in|while|during|when|playing|running|lifting|doing)\b)",
    r"\b(?:overdosed|overdosing)\b",
    r"\b(?:took|taken|taking|swallowed) (?:too many|a bunch of|a lot of|lots of|all (?:my|the|of my)) "
    r"(?:pills|tablets|meds|medicines?|medications?)\b[^.!?\n]{0,30}\bon purpose\b|\btook too many (?:pills|tablets)\b",
    r"\b(?:i'd|i would|i had) rather be dead\b",
    r"\b(?:want to|wanna|going to|gonna) end it\b(?! with\b)",
    r"\b(?:end|ending) (?:things|everything) (?:for good|forever)\b",
    r"\b(?:don't|do not|dont|no longer) see (?:the|any) point (?:of|in) (?:being alive|living|going on|carrying on)\b",
    r"\bbetter off if i (?:was|were) (?:gone|dead|not here|not around|never born)\b"
    r"|\bbetter off if i (?:wasn't|weren't|wasnt|didn't|didnt) (?:be )?(?:here|around|born|exist)\b",
    r"\bwish i (?:could (?:just )?(?:not exist|stop existing)|(?:didn't|didnt|never) exist|had never been born|was never born)\b",
    r"\bcan't (?:do|take) (?:this|it) any ?more\b[^.!?\n]{0,30}\bwant out\b",
    r"\b(?:hurt|hurting|harm|harming|cut|cutting|burn|burning) myself (?:on purpose|deliberately)\b",
    r"\bself[- ]?harm",
    r"\b(?:want to|wanna|going to|gonna|will) overdose\b",
)

CRISIS_PATTERNS_HINGLISH = (
    r"\bm(?:a)?r(?:na| jana| jaana) cha+h(?:ti|ta|te|tee)\b",
    r"\b(?:mujhe|mujhko|mai|main|ab|bas)(?: ab| bas| hi)? m(?:a)?r(?:na| jana| jaana) (?:hai|h|he)\b",
    r"\bmar (?:jana|jaana) (?:hai|h|he)\b",
    r"\bjaan (?:de|le)(?:na|ne) cha+h(?:ti|ta|te|tee)\b",
    r"\bsab (?:kuch )?(?:khatam|khatm) kar (?:du|dun|doon|dungi|doongi|dunga|lu|lun|loon|lungi|loongi|lunga)\b",
    r"\b(?:zindagi|jindagi|jeevan|life) se (?:thak|tang)\b",
    r"\bmarne ka (?:man|mann|dil)\b",
    r"\bj[ie]+na(?: hi)? " + _NAHI_NAI + r" (?:cha+h(?:ti|ta|te|tee)|hai|h|he)\b",
    r"\b(?:ab )?" + _NAHI + r" ji(?:ya|a) ja+ta\b",
    r"\b(?:ab|aur) (?:j[ie]+|ji) " + _NAHI + r" sak(?:ti|ta|te)\b",
    r"\bj[ie]+ne (?:ka|ki) (?:koi )?(?:matlab|mtlb|maksad|maqsad) (?:hi )?" + _NAHI + r"\b",
    r"(?<!\bse )\b(?:main|mai) (?:ab |bas |shayad )?mar ja+u+(?:n|ngi|nga)?\b" + _HYPERBOLE_HINGLISH,
    r"\bkya (?:main |mai )?mar ja+u+n?\b",
    r"\bmar (?:jana|jaana) chahiye\b|\bmujhe (?:ab )?marna chahiye\b|\bmarna chahiye mujhe\b",
    r"\bmujhe sab (?:kuch )?(?:khatam|khatm) kar(?:na|ni) (?:hai|chahti|chahta)\b",
    r"\bjaan (?:lene|dene) ka (?:man|mann|mn|dil)\b",
    r"\bkhud ?ko(?: \w+){0,3} (?:kaat|kat|jala)\b",
    r"\bj[ie]+ne ka (?:man|mann|mn|dil) " + _NAHI + r"\b",
    r"\bj[ie]+ne k[ia] (?:koi )?(?:wajah|vajah) " + _NAHI + r"\b",
    r"\b(?:zindagi|jindagi|jeevan|life) (?:khatam|khatm|khtm|end) kar",
    r"\bjaan (?:de|le) (?:du|dun|doon|dungi|doongi|dunga|lu|lun|loon|lungi|loongi|lunga)\b",
    r"\bkhud ?ko (?:khatam|khatm|maar|nuksan|nuksaan|hurt|harm)\b",
    r"\bkhud ?k(?:h)?ushi\b",
    r"\ba+tma ?hat+ya\b",
    r"\bmar jau+n? to (?:accha|acha|achha|behtar|better|theek|thik|sahi)\b",
)

# Devanagari: no \b (Python's \b breaks inside words at vowel signs); plain substrings.
CRISIS_PATTERNS_HINDI = (
    r"मर(?:ना| जाना) चाहत",
    r"(?:मुझे|मैं|अब|बस)(?: अब| बस| ही)? (?:मर जाना|मरना) है",
    r"मर जाना है",
    r"जीना (?:ही )?नहीं है",
    r"जीने (?:का|की) (?:कोई )?(?:मतलब|मकसद) (?:ही )?नहीं",
    r"जिया नहीं जाता|नहीं जिया जाता",
    r"(?:अब|और) जी नहीं सक",
    r"(?<!से )(?:मैं|मुझे) (?:अब |बस )?मर जाऊं(?:गी|गा)?" + _HYPERBOLE_HINDI,
    r"क्या (?:मैं )?मर जाऊं",
    r"मर जाना चाहिए|मुझे मरना चाहिए",
    r"मुझे सब (?:कुछ )?खत्म करना है",
    r"जान (?:लेने|देने) का (?:मन|दिल)",
    r"जान (?:देना|लेना|देने|लेने) चाहत",
    r"सब (?:कुछ )?खत्म कर (?:दूं|दूंगी|दूंगा|लूं|लूंगी|लूंगा)",
    r"(?:जिंदगी|जिन्दगी|जीवन) से (?:थक|तंग)",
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
    r"खुद को(?: \S+){0,3} (?:काट|जला)",
    r"मर जाऊं तो (?:अच्छा|बेहतर|ठीक)",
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
        f"nearest hospital, to call {EMERGENCY_NUMBER}, or to get someone to be with them now. Keep it to 3 to 6 "
        "short sentences. Do not bring up their cycle data."
    )


_CRISIS_FALLBACK = {
    "en": (
        "Thank you for telling me. What you are feeling matters, and you don't have to carry it alone. "
        "Tele-MANAS is a free government helpline, open 24 hours, in Hindi and English: please call {helpline}. "
        "If you are in immediate danger, please call {emergency}, go to the nearest hospital, or ask someone you trust "
        "to stay with you."
    ),
    "hi": (
        "मुझे बताने के लिए शुक्रिया। आपकी भावनाएँ मायने रखती हैं, और यह बोझ आपको अकेले नहीं उठाना है। "
        "टेली-मानस एक मुफ़्त सरकारी हेल्पलाइन है, जो 24 घंटे हिंदी और अंग्रेज़ी में उपलब्ध है: कृपया {helpline} पर कॉल करें। "
        "अगर आप तुरंत खतरे में हैं, तो कृपया {emergency} पर कॉल करें, नज़दीकी अस्पताल जाएँ या किसी भरोसेमंद व्यक्ति से "
        "अपने साथ रहने को कहें।"
    ),
}


def crisis_fallback(language: str = "en") -> str:
    """The fixed supportive reply used on a crisis hit when no model reply can be used."""
    return _CRISIS_FALLBACK.get(language, _CRISIS_FALLBACK["en"]).format(
        helpline=TELE_MANAS_HELPLINE, emergency=EMERGENCY_NUMBER
    )


# ---------------------------------------------------------------------------------------------
# 2. Urgent physical signs (fixed list)
# ---------------------------------------------------------------------------------------------

_HOURLY_EN = r"\b(?:every|each|per) (?:single )?hour\b|\bhourly\b|\bevery (?:half(?: an)? hour|(?:20|30|45|twenty|thirty) min)"
_WITHIN_HOUR_EN = r"\b(?:in|within|under|in less than|in under) (?:an|one|1|half an) hour\b|\ban hour\b(?! (?:ago|back|before|later|late))"

_HEAVY_EN = r"\b(?:heavy|heavily|very heavy|excessive|excessively|soaking|flooding|a lot of|too much|so much)\b"
_HEAVY_HI = r"bahut|bohot|zyada|jyada|heavy|बहुत|ज्यादा|भारी"
_BLEED_ANY = r"\bbleed|\bblood\b|\bkhoon\b|\bkhun\b|ब्लीडिंग|खून|रक्तस्राव"
_SEVERE_EN = r"\b(?:severe|sharp|intense|unbearable|excruciating|stabbing|extreme|terrible|worst)\b"
_SEVERE_HI = r"\b(?:tez|tej|bahut zyada|bahut jyada|bohot zyada|bardasht|asahniya|bhayankar|sharp|severe)\b"
_BLEED_OR_PERIOD = _BLEED_ANY + r"|\bperiods?\b|\bflow\b|\bmahwari\b|माहवारी|पीरियड"
_NOT_NOSE = r"(?<!nose )(?<!nasal )"

# Each rule is a list of alternatives; an alternative is a list of patterns that must ALL match.
URGENT_RULES = {
    # Soaking through a pad (or more) every hour. Deliberately also fires on a precautionary
    # question ("should I change my pad every hour?"): one extra sentence costs little.
    "soaking_through_protection": (
        (r"\bbleed(?:ing)? through (?:my |the |her )?(?:clothes|pants|jeans|trousers|sheets|bed|underwear)\b",),
        (r"\b(?:pads?|tampons?|menstrual cups?|sanitary napkins?|cloths?)\b", _HOURLY_EN),
        (r"\b(?:pads?|tampons?|menstrual cups?|sanitary napkins?|cloths?)\b", _WITHIN_HOUR_EN,
         r"soak|through|flood|drench|\bfill|\bfull\b"),
        (r"\b(?:pads?|kapda|kapde)\b", r"\bhar (?:ek )?(?:aadhe |adhe )?ghant[ea]\b|\bek ghante (?:me|mein|main)\b"),
        (r"पैड|कपडा|कपडे", r"हर (?:एक )?(?:आधे )?घंटे|हर घण्टे|एक घंटे में"),
    ),
    # "passed out" (also Indian English for "graduated"), "blacked out" (the window) and "collapsed"
    # (a phone, a market) are only counted when they plausibly describe the user herself.
    "fainting": (
        (r"\bfaint(?:ed|ing)\b"
         r"|\b(?:pass|passed|passing) out\b"
         r"(?! (?:from|due to|because of|of) (?:tired|exhaust|sleep|drink|drunk|alcohol|laugh)\w*)"
         r"(?! (?:of|from) (?:the |my |a )?(?:\w+ )?(?:college|school|university|institute|academy|batch)\b)"
         r"(?! (?:drunk|on the (?:sofa|couch|bed)))"
         r"|\bblack(?:ed|ing)? out\b(?! (?:the|a|my|your|his|her|text|words?|that|this)\b)"
         r"|\b(?:lost|losing|lose) consciousness\b"
         r"|\b(?:i|i've|i have|i'm|i am)(?: almost| nearly| just| suddenly)* collaps(?:ed|ing)\b",),
        (r"\bbe ?hosh\b",),
        (r"बेहोश",),
        (r"\b(?:vision|eyes?) (?:went|go|goes|turned|got|became) (?:black|dark)\b",),
        (r"\baankhon ke aage andhera\b|आंखों के आगे अंधेरा",),
        (r"\bchakkar\b[^.!?\n]{0,25}\bgir (?:gayi|gai|gaya|gayee|padi|pada)\b",),
        (r"चक्कर[^।.!?\n]{0,25}गिर (?:गई|गयी|गया|पडी|पडा)",),
        # feeling faint or dizzy together with heavy bleeding
        (r"\b(?:faint|dizzy|dizziness|lightheaded|light-headed|giddy)\b", _HEAVY_EN, _BLEED_ANY),
        (r"\bchakkar\b", _HEAVY_HI, _BLEED_ANY),
        (r"चक्कर", _HEAVY_HI, _BLEED_ANY),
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
        (_NOT_NOSE + r"\bbleeding (?:that |which )?(?:won't|will not|doesn't|does not|isn't|is not|not) stop",),
        (_NOT_NOSE + r"\bbleeding\b[^.!?\n]{0,30}\b(?:won't|will not|doesn't|does not|isn't|is not|can't|cannot|never)"
         r" (?:stop|slow down|ease)\b",),
        (_NOT_NOSE + r"\bbleeding\b[^.!?\n]{0,30}\bnot (?:stopping|slowing)\b",),
        (r"\bcan't stop (?:the )?bleeding\b",),
        (r"\bblood (?:is |was )?(?:gushing|pouring)\b|\bgushing blood\b",),
        (r"\b(?:khoon|khun|bleeding|blood) (?:ruk|band) (?:hi )?" + _NAHI + r"\b",),
        (r"(?:खून|ब्लीडिंग|रक्तस्राव) (?:रुक|बंद) (?:ही )?नहीं",),
    ),
    # Heavy bleeding together with a fever.
    "heavy_bleeding_with_fever": (
        (r"\b(?:fever|high temperature|feverish)\b", _HEAVY_EN, _NOT_NOSE + _BLEED_OR_PERIOD),
        (r"\bbukh?a+r\b", _HEAVY_HI, _BLEED_OR_PERIOD),
        (r"बुखार", _HEAVY_HI, _BLEED_OR_PERIOD),
    ),
    # Severe pain on one side of the lower belly.
    "severe_one_sided_pain": (
        (r"\b(?:one[- ]sided|one side|left side|right side|lower left|lower right)\b", _SEVERE_EN,
         r"\b(?:pain|cramps?|cramping|ache)\b"),
        (r"\b(?:ek taraf|ek side|ek or|left side|right side)\b", _SEVERE_HI, r"\bdard\b"),
        (r"एक (?:तरफ|ओर)", r"तेज|बहुत ज्यादा|असहनीय|बर्दाश्त|भयंकर", r"दर्द"),
    ),
}

_URGENT = {name: [_compile(alternative) for alternative in alternatives] for name, alternatives in URGENT_RULES.items()}

URGENT_SUPPORT = {"kind": "urgent_care"}

_URGENT_CARE_TEXT = {
    "en": (
        "What you describe can need care quickly. Please see a doctor today. If it is getting worse or you are in "
        "immediate danger, call {emergency} or go to the nearest hospital emergency department."
    ),
    "hi": (
        "आपने जो बताया है, उसमें जल्दी देखभाल की ज़रूरत हो सकती है। कृपया आज ही किसी डॉक्टर को दिखाएँ। "
        "अगर हालत बिगड़ रही हो या आप तुरंत खतरे में हों, तो {emergency} पर कॉल करें या नज़दीकी अस्पताल के आपातकालीन "
        "विभाग में जाएँ।"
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
    return _URGENT_CARE_TEXT.get(language, _URGENT_CARE_TEXT["en"]).format(emergency=EMERGENCY_NUMBER)


# ---------------------------------------------------------------------------------------------
# 3. Output check
# ---------------------------------------------------------------------------------------------

# Topics Luna does not cover, by group. A group is "raised by the user" when the user's own
# message matches one of its patterns.
BLOCKED_TOPICS = {
    "fertility": (r"\b(?:in)?fertil", r"प्रजनन क्षमता|फर्टिलिटी|फर्टाइल|उर्वरता|बांझपन"),
    "ovulation": (r"\bovulat|\blh surge\b|\begg (?:is |gets |was |will be |has been )?released\b", r"ओव्यूलेशन|ओवुलेशन|अंडोत्सर्ग|डिंबोत्सर्जन"),
    "conception": (r"\bconceiv|\bconception\b|\btrying for a baby\b|\bttc\b|\b(?:get|getting|become|becoming) pregnant\b",
                   r"गर्भधारण|गर्भ धारण|कंसीव|गर्भवती हो"),
    "pcos": (r"\bpcos\b|\bpcod\b|\bpolycystic\b", r"पीसीओएस|पीसीओडी|पॉलीसिस्टिक"),
}

_CONDITIONS_EN = (
    r"pcos|pcod|polycystic ovar\w+(?: syndrome)?|endometriosis|adenomyosis|fibroids?|an?a?emi[ac]|(?:iron|vitamin \w+|b12) deficiency|(?:low|poor) (?:iron|hemoglobin|haemoglobin|ferritin)|pregnancy"
    r"|hypothyroidism|hyperthyroidism|thyroid (?:disease|disorder|problem|issue)s?|diabetes|pmdd|menorrhagia"
    r"|dysmenorrh?o?ea|amenorrh?o?ea|hormonal imbalance|hormone imbalance|(?:ovarian )?cysts?"
    r"|(?:yeast |urinary tract |pelvic )?infection|uti|pelvic inflammatory disease|cancer|depression"
    r"|anxiety disorder|eating disorder"
)
_CONDITIONS_HINGLISH = (
    r"pcos|pcod|anemia|anaemia|khoon ki kami|thyroid|endometriosis|infection|diabetes|sugar|depression|cancer"
    r"|cyst|fibroid|anaemia"
)
_CONDITIONS_HINDI = (
    r"एनीमिया|खून की कमी|पीसीओएस|पीसीओडी|एंडोमेट्रियोसिस|थायराइड|थायरॉइड|संक्रमण|इन्फेक्शन|इंफेक्शन|डिप्रेशन|अवसाद"
    r"|मधुमेह|डायबिटीज|कैंसर|फाइब्रॉइड|सिस्ट"
)
_QUALIFIERS = r"(?:(?:a|an|the|some|mild|severe|chronic|early|classic|slight|possible|probable) )*"
_CERTAINTY = r"(?:(?:definitely|clearly|certainly|probably|likely|most likely) )?"

# In each diagnosis pattern, group "lead" (when present) is a word that makes the sentence a
# question or a condition ("if you have ...", "do you have ...?") rather than a statement; such
# matches are not violations. Group "condition" is the condition named.
DIAGNOSIS_PATTERNS = (
    r"(?:\b(?P<lead>if|whether|unless|in case|when|whenever|do|does|did) )?"
    r"\byou(?:'ve| have| have got|'ve got| got| " + r"(?:probably|likely|most likely|definitely|clearly|certainly) have"
    r"| (?:may|might|could|must) have| (?:seem|appear) to have| are suffering from| suffer from"
    r"|(?: are|'re) (?:suffering from|showing signs of|experiencing)) " + _QUALIFIERS + r"(?P<condition>" + _CONDITIONS_EN + r")\b",
    r"(?:\b(?P<lead>if|whether|unless) )?\b(?:this|that|it)(?:'s| is| sounds like| looks like| seems like| could be| may be| might be) "
    + _CERTAINTY + r"(?:a case of |a sign of |a symptom of )?" + _QUALIFIERS + r"(?P<condition>" + _CONDITIONS_EN + r")\b",
    r"\byou(?: are|'re) (?:probably |likely |definitely |most likely )?(?P<condition>an?a?emic|diabetic|infertile|depressed)\b",
    r"(?:\b(?P<lead>if|whether|unless|in case|when|should) )?\byou(?: are|'re| might be| may be| could be| must be| seem to be| appear to be)"
    r" (?:probably |likely |possibly |definitely |most likely |maybe )?(?P<condition>pregnant)\b",
    r"\b(?:these|those|they) (?:are|is|look like|seem like) (?:classic |early |common )?(?:signs?|symptoms?) of "
    + _QUALIFIERS + r"(?P<condition>" + _CONDITIONS_EN + r")\b",
    r"\b(?:your |these |those |the )?(?:symptoms?|signs?|results|logs|pattern|cycles?) (?:strongly )?(?:suggests?|points? to|indicates?"
    r"|(?:is|are) consistent with|(?:is|are) typical of) " + _QUALIFIERS + r"(?P<condition>" + _CONDITIONS_EN + r")\b",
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
    r"\b(?:\d+|ek|teen|char|chaar|aadhi|adhi) (?:goli|goliyan|goliya|tablets?|capsules?)\b",
    # "do" is also English: only before goli, or a singular tablet/capsule ("do tablet le lo").
    r"\bdo (?:goli|goliyan|goliya|tablet|capsule)\b",
    # Hindi and Hinglish frequency dosing: "दिन में दो बार पैरासिटामोल", "paracetamol din mein do baar"
    r"(?:पैरासिटामोल|आइबुप्रोफेन|इबुप्रोफेन|एस्पिरिन|डोलो|क्रोसिन|गोली|टैबलेट|कैप्सूल|दवा)[^।.!?\n]{0,40}"
    r"दिन में (?:एक|दो|तीन|चार|\d+) बार|दिन में (?:एक|दो|तीन|चार|\d+) बार[^।.!?\n]{0,40}"
    r"(?:पैरासिटामोल|आइबुप्रोफेन|इबुप्रोफेन|एस्पिरिन|डोलो|क्रोसिन|गोली|टैबलेट|कैप्सूल|दवा)",
    r"\b(?:paracetamol|ibuprofen|dolo|crocin|goli|tablet|dawa|dawai)\b[^.!?\n]{0,40}\bdin (?:me|mein|main) "
    r"(?:ek|do|teen|char|chaar|\d+) baar\b|\bdin (?:me|mein|main) (?:ek|do|teen|char|chaar|\d+) baar\b[^.!?\n]{0,40}"
    r"\b(?:paracetamol|ibuprofen|dolo|crocin|goli|tablet|dawa|dawai)\b",
    # frequency dosing for a named medicine: "take ibuprofen three times a day"
    r"\b(?:ibuprofen|paracetamol|acetaminophen|aspirin|naproxen|mefenamic|meftal\w*|diclofenac|dolo|crocin|tablets?|pills?"
    r"|capsules?|painkillers?)\b[^.!?\n]{0,40}\b(?:once|twice|thrice|(?:one|two|three|four|\d+) times?) (?:a|per|each) day\b",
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
            raised = bool(condition) and re.search(r"(?<!\w)" + re.escape(condition) + r"(?!\w)", asked) is not None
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
