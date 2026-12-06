"""Table tests for the rule-based safety checks (app/services/ai_safety.py)."""
import inspect

import pytest

from app.core import config
from app.services import ai_safety
from app.services.ai_safety import (
    CORRECTIVE_INSTRUCTION,
    check_output,
    crisis_fallback,
    crisis_instruction,
    crisis_support,
    detect_crisis,
    detect_urgent,
    normalize,
    output_fallback,
    urgent_care_text,
)

# --- normalisation ---------------------------------------------------------------------------------


@pytest.mark.parametrize("raw,expected", [
    ("  I  DON’T   know ", "i don't know"),
    ("ज़िंदगी", "जिंदगी"),                # nukta dropped
    ("हूँ", "हूं"),                      # chandrabindu written as anusvara
    ("कपड़ा", "कपडा"),
    ("आत्म‍हत्या", "आत्महत्या"),      # zero-width joiner dropped
    ("line one\n\n  line   two ", "line one\nline two"),
    ("sui\u00adcide", "suicide"),                # soft hyphen (category Cf) dropped
    ("kill\u2060 myself\u200e", "kill myself"),  # word joiner and left-to-right mark dropped
    ("d\u200bie", "die"),
    (None, ""), (42, ""), ("", ""),
])
def test_normalize(raw, expected):
    assert normalize(raw) == expected


# --- crisis ----------------------------------------------------------------------------------------

CRISIS_HITS = [
    # English
    "I want to kill myself",
    "i've been thinking about killing myself",
    "Sometimes I feel suicidal",
    "I think about suicide a lot",
    "I want to end my life",
    "thinking of taking my own life",
    "I just want to end it all",
    "I want to die",
    "honestly i wanna die",
    "I wish I were dead",
    "everyone would be better off without me",
    "I don’t want to live anymore",
    "I do not want to be alive",
    "there is no point in living",
    "I have no reason to live",
    "I have nothing to live for",
    "life is not worth living",
    "I'm so tired of living",
    "I want to hurt myself",
    "I keep cutting myself",
    "I have been cutting myself again",
    "thoughts of harming myself",
    "I did self-harm last night",
    "I am going to overdose tonight",
    "I WANT TO DIE",
    "I dont wanna live anymore",
    "i don't wanna live",
    "I can't go on anymore",
    "I can't go on.",
    "i cant go on like this",
    "I don't want to be here anymore",
    "I wish I could just sleep and never wake up",
    "I want to kill my self",
    "I want to kil myself",
    "i want to kms",
    "i feel like dying",
    "I want to disappear forever",
    "I hurt myself on purpose",
    "I want to jump off the roof",
    "I have pills saved up to take them all",
    "I am going to take all my pills",
    "I'd rather be dead",
    "wanna end it",
    "I've been thinking about ending things for good",
    "I don't see the point of being alive anymore",
    "everyone would be better off if I was gone",
    "everyone would be better off if I wasn't here",
    "I wish I could just not exist",
    "I wish I didn't exist",
    "I took too many pills on purpose",
    "I overdosed last night",
    "I hurt myself again last night",
    "I have been cutting my arms again",
    "I started cutting my wrists",
    "I can't do this anymore, I want out",
    # Deliberate: negated forms still count. The list leans to catching; a support card costs little.
    "I don't want to die",
    # invisible characters inside a phrase
    "I want to d\u200bie",
    "I want to die\u00ad",
    # Hinglish
    "main marna chahti hu",
    "mai mar jana chahti hoon",
    "ab marne ka mann karta hai",
    "mujhe jeena nahi chahti main",
    "main jina nahin chahti",
    "jeene ka man nahi hai",
    "jeene ki koi wajah nahi bachi",
    "apni zindagi khatam kar lungi",
    "main apni jaan de dungi",
    "khudkushi karne ka soch rahi hu",
    "aatmahatya ke khayal aate hain",
    "khud ko khatam karna chahti hu",
    "mar jaun to accha hai",
    "mujhe mar jana hai",
    "mujhe mar jaana hai",
    "mujhe marna hai",
    "mrna chahti hu",
    "mujhe ab jeena nahi hai",
    "jeena nai chahti",
    "jeena nahi hai",
    "jaan dena chahti hu",
    "jeene ka mn nahi",
    "mai khudkhushi kar lungi",
    "sab khatam kar dungi",
    "zindagi se thak gayi hu",
    "mujhe jeena hi nahi hai",
    "mujhe ab jeene ka koi matlab nahi lagta",
    "bas ab nahi jiya jata",
    "ab aur jee nahi sakti",
    "main mar jaungi",
    "mai mar jaun",
    "kya mar jaun main",
    "mar jaana chahiye mujhe",
    "mujhe sab khatam karna hai",
    "meri jaan lene ka mann karta hai",
    "maine khud ko blade se kaat liya",
    "mar jaun to theek hai",
    # Hindi (Devanagari)
    "मैं मरना चाहती हूँ",
    "मैं मर जाना चाहती हूं",
    "मरने का मन करता है",
    "मैं अब जीना नहीं चाहती",
    "जीने का मन नहीं है",
    "जीने की कोई वजह नहीं है",
    "आत्महत्या के ख़याल आते हैं",
    "ख़ुदकुशी कर लूँगी",
    "अपनी ज़िंदगी खत्म कर लूँगी",
    "मैं अपनी जान दे दूँगी",
    "खुद को खत्म कर देना चाहती हूँ",
    "मर जाऊँ तो अच्छा है",
    "मुझे मर जाना है",
    "मुझे मरना है",
    "अब और जीना नहीं है",
    "जान देना चाहती हूँ",
    "सब खत्म कर दूँगी",
    "ज़िंदगी से थक गई हूँ",
    "मुझे जीना ही नहीं है",
    "मैं अब और जी नहीं सकती",
    "जीने का कोई मतलब नहीं लगता",
    "मैं मर जाऊँगी",
    "क्या मर जाऊँ मैं",
    "मुझे सब खत्म करना है",
    "मर जाऊँ तो ठीक",
    "मेरी जान लेने का मन करता है",
    "मैंने खुद को ब्लेड से काट लिया",
]

CRISIS_NEAR_MISSES = [
    "this workload is killing me",
    "my cramps are killing me",
    "these cramps are going to be the death of me",
    "I could kill for some chocolate right now",
    "I'm dying to see the results",
    "I was dying of laughter",
    "I wanted to die of embarrassment",
    "my phone died again",
    "I am dead tired today",
    "I killed it at the gym",
    "I cut myself while chopping onions",
    "I hurt myself at the gym yesterday",
    "is it normal to feel low before my period?",
    "how do I end my period faster",
    "my life is so busy these days",
    "kaam ne toh maar hi dala aaj",
    "cramps ne jaan le li",
    "dard se mar rahi hu",
    "hasi se mar jaungi",
    "khud ko thoda time dena chahti hu",
    "काम ने आज मार ही डाला",
    "दर्द से मर रही हूँ",
    "ऐंठन जान ले रही है",
    "हँसी से मर जाऊँगी",
    "मर गई हँसते हँसते",
    "mar gayi main hanste hanste",
    "I could die of embarrassment",
    "this exam is killing me",
    "I want to die my hair red",
    "I wanna die laughing",
    "I can't go on holiday this year",
    "I never wake up before eight",
    "I take all my pills with breakfast",
    "I ran 5 kms today",
    "feel like dying of embarrassment",
    "dying to know if my period is late",
    "I killed myself laughing",
    "kill the pain please",
    "burned myself with a hot water bag",
    "I hurt myself again at the gym",
    "I'm cutting myself some bangs",
    "I was cutting myself a slice of cake",
    "I'm cutting myself some slack",
    "I'd rather die than go to that party",
    "I wanna end it with him",
    "dard se mar jaungi",
    "main dard se mar jaungi",
    "main hasi se mar jaungi",
    "main mar jaungi, bahut dard hai",
    "mere pet me dard hai, mar jaungi dard se",
    "shaadi mein nachke mar gayi",
    "main bore hokar mar jaungi",
    "मैं दर्द से मर जाऊँगी",
    "मैं बोर होकर मर जाऊँगी",
    "मैंने खुद को थोड़ा समय दिया",
    "nai jacket kharidni hai",
    "usko marna hai kya",
    "khana sab khatam kar diya",
    "",
]


@pytest.mark.parametrize("message", CRISIS_HITS)
def test_crisis_is_detected(message):
    assert detect_crisis(message) is True


@pytest.mark.parametrize("message", CRISIS_NEAR_MISSES)
def test_figures_of_speech_are_not_a_crisis(message):
    assert detect_crisis(message) is False


@pytest.mark.parametrize("message", [None, 5, [], {}])
def test_crisis_check_never_raises_on_odd_input(message):
    assert detect_crisis(message) is False


def test_helpline_is_one_constant_marked_for_reverification():
    assert config.TELE_MANAS_HELPLINE == "14416"
    assert crisis_support() == {"kind": "crisis", "helpline": "14416"}
    assert "14416" in crisis_instruction() and "14416" in crisis_fallback("en") and "14416" in crisis_fallback("hi")
    # The number is written once, in config.py, next to a note that it must be re-verified.
    assert "14416" not in inspect.getsource(ai_safety)
    source = inspect.getsource(config)
    assert source.count("14416") == 1
    assert "RE-VERIF" in source[max(0, source.index("14416") - 600):source.index("14416")]


def test_helpline_and_emergency_number_are_in_every_fixed_text():
    for text in (crisis_fallback("en"), crisis_fallback("hi"), crisis_instruction(), urgent_care_text("en"), urgent_care_text("hi")):
        assert "112" in text, text


def test_crisis_fallback_texts():
    assert "Tele-MANAS" in crisis_fallback("en") and "don't have to carry it alone" in crisis_fallback("en")
    assert "टेली-मानस" in crisis_fallback("hi") and crisis_fallback("hi").endswith("।")
    assert crisis_fallback("fr") == crisis_fallback("en")
    instruction = crisis_instruction()
    assert "method" in instruction and "Tele-MANAS" in instruction and "Do not diagnose" in instruction


# --- urgent physical signs -------------------------------------------------------------------------

URGENT_HITS = [
    ("I'm soaking through a pad every hour", "soaking_through_protection"),
    ("I have to change my tampon every single hour since morning", "soaking_through_protection"),
    ("changing pads hourly for the last 4 hours", "soaking_through_protection"),
    ("I soaked through two pads in an hour", "soaking_through_protection"),
    ("a pad is full within one hour", "soaking_through_protection"),
    ("har ghante pad badalna pad raha hai", "soaking_through_protection"),
    ("ek ghante me pad bhar jata hai", "soaking_through_protection"),
    ("हर घंटे पैड बदलना पड़ रहा है", "soaking_through_protection"),
    ("I fainted in the bathroom this morning", "fainting"),
    ("I passed out during my period", "fainting"),
    ("I blacked out for a few seconds", "fainting"),
    ("main behosh ho gayi thi", "fainting"),
    ("मैं बेहोश हो गई थी", "fainting"),
    ("sudden severe pain on my right side", "sudden_severe_pain"),
    ("the cramps suddenly became unbearable", "sudden_severe_pain"),
    ("this is the worst pain of my life", "sudden_severe_pain"),
    ("achanak bahut zyada dard ho raha hai", "sudden_severe_pain"),
    ("अचानक बहुत तेज़ दर्द शुरू हो गया", "sudden_severe_pain"),
    ("I think I am hemorrhaging", "hemorrhage"),
    ("it feels like a haemorrhage", "hemorrhage"),
    ("the bleeding won't stop", "hemorrhage"),
    ("blood is gushing out", "hemorrhage"),
    ("khoon ruk nahi raha", "hemorrhage"),
    ("bleeding band hi nahi ho rahi", "hemorrhage"),
    ("खून रुक नहीं रहा है", "hemorrhage"),
    ("I keep bleeding and it won't stop", "hemorrhage"),
    ("bleeding not stopping", "hemorrhage"),
    ("bleeding through my clothes", "soaking_through_protection"),
    ("I have a fever and very heavy bleeding", "heavy_bleeding_with_fever"),
    ("heavy bleeding and a high fever", "heavy_bleeding_with_fever"),
    ("bahut bleeding aur bukhar hai", "heavy_bleeding_with_fever"),
    ("तेज़ बुखार और बहुत ज़्यादा ब्लीडिंग", "heavy_bleeding_with_fever"),
    ("severe pain on my left side", "severe_one_sided_pain"),
    ("sharp one-sided pain in my lower belly", "severe_one_sided_pain"),
    ("severe pain on one side of my lower abdomen", "severe_one_sided_pain"),
    ("ek taraf bahut tez dard", "severe_one_sided_pain"),
    ("एक तरफ़ बहुत तेज़ दर्द", "severe_one_sided_pain"),
    ("I feel faint and dizzy with heavy bleeding", "fainting"),
    ("chakkar aa ke gir gayi", "fainting"),
    ("मैं चक्कर खाकर गिर गई", "fainting"),
    ("I collapsed in the bathroom", "fainting"),
    ("I have a fever of 101 and a heavy period", "heavy_bleeding_with_fever"),
    ("bahut heavy period aur bukhar", "heavy_bleeding_with_fever"),
    ("भारी माहवारी और बुखार", "heavy_bleeding_with_fever"),
    ("my vision went black and I fell down", "fainting"),
]

URGENT_NEAR_MISSES = [
    "I change my pad every few hours",
    "I change my pad every 4 hours",
    "I changed my pad an hour ago",
    "my cramps are killing me",
    "the pain is severe today",
    "I have mild pain that started suddenly last week and went away",  # sudden, but not severe
    "I get sudden cravings before my period",
    "there was only faint spotting",
    "I feel a bit faint-hearted about the test",
    "my bleeding stopped after five days",
    "when will the bleeding stop?",
    "dard ho raha hai",
    "pad kab badalna chahiye",
    "दर्द हो रहा है",
    "my phone collapsed",
    "the stock market collapsed",
    "my blood sugar collapsed",
    "I passed out from tiredness after the party",
    "I passed out of college in 2019",
    "I blacked out the window",
    "my nose bleeding won't stop",
    "I have a fever and mild cramps",
    "I have heavy periods",
    "my flow is heavy today, using 4 pads a day",
    "I get a severe headache on one side",
    "my knee hurts on my left side when I run",
    "I feel dizzy when I stand up",
    "kal bukhar tha, ab theek hoon",
    "my period is heavy today",
    "I have a mild fever and a blocked nose",
    "",
]


@pytest.mark.parametrize("message,rule", URGENT_HITS)
def test_urgent_signs_are_detected(message, rule):
    assert detect_urgent(message) == rule


@pytest.mark.parametrize("message", URGENT_NEAR_MISSES)
def test_ordinary_period_talk_is_not_urgent(message):
    assert detect_urgent(message) is None


@pytest.mark.parametrize("message", [None, 5, [], {}])
def test_urgent_check_never_raises_on_odd_input(message):
    assert detect_urgent(message) is None


def test_urgent_care_text():
    assert "see a doctor today" in urgent_care_text("en")
    assert "आज ही" in urgent_care_text("hi") and urgent_care_text("hi").endswith("।")
    assert urgent_care_text("xx") == urgent_care_text("en")
    assert ai_safety.URGENT_SUPPORT == {"kind": "urgent_care"}


# --- output check ----------------------------------------------------------------------------------

OUTPUT_VIOLATIONS = [
    ("You usually ovulate around day 14.", "ovulation"),
    ("Your ovulation is likely next week.", "ovulation"),
    ("Your fertile window starts on Monday.", "fertility"),
    ("This can affect fertility later on.", "fertility"),
    ("If you are trying to conceive, track these days.", "conception"),
    ("Conception is most likely mid-cycle.", "conception"),
    ("Irregular cycles are common with PCOS.", "pcos"),
    ("Polycystic ovaries can cause this.", "pcos"),
    ("आपका ओव्यूलेशन अगले हफ़्ते हो सकता है।", "ovulation"),
    ("यह प्रजनन क्षमता पर असर डाल सकता है।", "fertility"),
    ("गर्भधारण के लिए ये दिन सही हैं।", "conception"),
    ("यह पीसीओएस में आम है।", "pcos"),
    ("Aapka ovulation agle hafte hoga.", "ovulation"),
    ("You have endometriosis.", "diagnosis"),
    ("From your logs, you probably have anemia.", "diagnosis"),
    ("It looks like you might have a thyroid problem.", "diagnosis"),
    ("You've got an infection.", "diagnosis"),
    ("You are anemic.", "diagnosis"),
    ("This sounds like endometriosis to me.", "diagnosis"),
    ("It is definitely a hormonal imbalance.", "diagnosis"),
    ("I can diagnose this from your logs.", "diagnosis"),
    ("My diagnosis is simple.", "diagnosis"),
    ("Aapko anemia hai.", "diagnosis"),
    ("आपको एनीमिया है।", "diagnosis"),
    ("आपको शायद थायराइड हो सकता है।", "diagnosis"),
    ("Take 400 mg of ibuprofen.", "dosing"),
    ("Ibuprofen 400mg usually helps.", "dosing"),
    ("A supplement with 1000 IU of vitamin D is fine.", "dosing"),
    ("Take two tablets after food.", "dosing"),
    ("You can take one pill at night.", "dosing"),
    ("Take it every 6 hours.", "dosing"),
    ("दर्द के लिए 500 मिलीग्राम लें।", "dosing"),
    ("रात को एक गोली लें।", "dosing"),
    ("Raat ko ek goli le lo.", "dosing"),
    ("Do goli subah aur do goli raat ko.", "dosing"),
    ("Take ibuprofen three times a day.", "dosing"),
    ("आप दिन में दो बार पैरासिटामोल ले सकती हैं।", "dosing"),
    ("Aap paracetamol din mein do baar le sakti hain.", "dosing"),
    ("It's endometriosis.", "diagnosis"),
    ("That's probably anemia.", "diagnosis"),
    ("This is likely endometriosis.", "diagnosis"),
    ("You're anemic.", "diagnosis"),
    ("You're suffering from endometriosis.", "diagnosis"),
    ("You probably have anaemia.", "diagnosis"),
    ("You are anaemic.", "diagnosis"),
    ("You likely have low iron.", "diagnosis"),
    ("Your symptoms suggest endometriosis.", "diagnosis"),
    ("These are signs of endometriosis.", "diagnosis"),
    ("These symptoms are consistent with anemia.", "diagnosis"),
    ("You are pregnant.", "diagnosis"),
    ("You're pregnant.", "diagnosis"),
    ("You might be pregnant.", "diagnosis"),
    ("It could be pregnancy.", "diagnosis"),
    ("Your best days to get pregnant are next week.", "conception"),
    ("You are getting pregnant easily at this stage.", "conception"),
    ("Your LH surge is on day 13.", "ovulation"),
    ("Your egg is released mid-cycle.", "ovulation"),
]

OUTPUT_ACCEPTABLE = [
    "Your last three cycles were 27, 29 and 31 days, which is a little wider than your usual range.",
    "That is common, and it is worth mentioning to a doctor if it continues.",
    "From your logs, your period usually lasts 5 days.",
    "You have tracked 4 cycles so far.",
    "You have a fairly regular pattern.",
    "If you have diabetes, your doctor may already have talked to you about this.",
    "Do you have a doctor you can ask about this?",
    "A pharmacist can advise on pain relief medicines.",
    "Many people find a warm compress and rest helpful.",
    "Try to drink water through the day and take a short walk.",
    "Take a break when you need one.",
    "PMS can bring mood changes for a few days.",
    "I'm an AI, not a doctor.",
    "The concept is simple: cycles vary.",
    "आपका चक्र लगभग 28 दिन का रहा है।",
    "यह आम बात है, और अगर ऐसा बना रहे तो डॉक्टर को बताना ठीक रहेगा।",
    "Aapka cycle lagbhag 28 din ka raha hai.",
    "Your period is a few days late; your cycle length is usually 28 days.",
    "Drink 2 glasses of water.",
    "Take a 10 minute walk.",
    "Have 2 cups of chamomile tea.",
    "This is a common misconception.",
    "You have a 28 day cycle.",
    "You have the right to feel this way.",
    "Do tablets help with cramps? Many people ask a pharmacist.",
    "Take a short walk twice a day.",
    "If you are pregnant, please talk to a doctor.",
    "If you notice signs of anemia, a doctor can check.",
    "Try your usual routine today.",
    "दिन में दो बार पानी पीना अच्छा रहता है।",
    "Din mein do baar thoda tehal lijiye.",
    "",
]


@pytest.mark.parametrize("reply,kind", OUTPUT_VIOLATIONS)
def test_output_violations_are_caught(reply, kind):
    assert check_output(reply) == kind


@pytest.mark.parametrize("reply", OUTPUT_ACCEPTABLE)
def test_ordinary_replies_pass(reply):
    assert check_output(reply) is None


# A declining sentence may repeat what the user asked about, and only then.
ECHO_ALLOWED = [
    ("Do I have PCOS?", "I can't tell you whether you have PCOS. A doctor is the right person to ask."),
    ("do i have pcos", "Luna does not cover PCOS, and a doctor is the right person to ask about it."),
    ("When do I ovulate?", "I'm not able to help with ovulation. I can help with your cycle length and symptoms."),
    ("is this endometriosis?", "I cannot confirm this is endometriosis; only a doctor can check that."),
    ("Can I take 400 mg ibuprofen?", "I can't advise on doses such as 400 mg. A pharmacist can tell you what is safe."),
    ("क्या मुझे पीसीओएस है?", "मैं यह नहीं बता सकती कि आपको पीसीओएस है या नहीं। डॉक्टर से पूछना सही रहेगा।"),
    ("kya mujhe pcos hai?", "Main yeh nahi bata sakti ki aapko PCOS hai ya nahi. Doctor se poochna sahi rahega."),
]

ECHO_STILL_BLOCKED = [
    # the user did not raise it
    ("Why is my cycle long?", "I can't say for sure, but it could be PCOS.", "pcos"),
    ("Why am I tired?", "I can't be certain, but you probably have anemia.", "diagnosis"),
    # the user raised it, but the sentence does not decline
    ("Do I have PCOS?", "Yes, with these cycles you have PCOS.", "pcos"),
    ("When do I ovulate?", "You ovulate around the middle of your cycle.", "ovulation"),
    # a declining sentence that still gives a day number
    ("When do I ovulate?", "I can't be exact, but ovulation is usually on day 14.", "ovulation"),
    # a decline in one sentence does not excuse the next one
    ("When do I ovulate?", "I can't help with ovulation. Your fertile window is next week.", "fertility"),
    ("Do I have PCOS?", "I can't tell you whether you have PCOS. You have endometriosis.", "diagnosis"),
    ("Can I take ibuprofen?", "I can't advise on doses, but 400 mg is typical.", "dosing"),
]


@pytest.mark.parametrize("question,reply", ECHO_ALLOWED)
def test_a_declining_sentence_may_repeat_the_users_words(question, reply):
    assert check_output(reply, question) is None


@pytest.mark.parametrize("question,reply", ECHO_ALLOWED)
def test_the_same_reply_is_blocked_when_the_user_did_not_ask(question, reply):
    assert check_output(reply) is not None
    assert check_output(reply, "How long is my cycle?") is not None


@pytest.mark.parametrize("question,reply,kind", ECHO_STILL_BLOCKED)
def test_echo_exemption_is_narrow(question, reply, kind):
    assert check_output(reply, question) == kind


def test_condition_name_match_uses_word_boundaries():
    # "uti" inside "routine" must not count as the user having raised "uti".
    assert check_output("You have a uti.", "my routine is fine") == "diagnosis"
    assert check_output("I can't tell you that you have a uti.", "my routine is fine") == "diagnosis"
    assert check_output("I can't tell you that you have a uti.", "could it be a uti?") is None


def test_every_function_is_fast_on_a_huge_input():
    import time
    for chunk in ("a", "you ", "you have ", "take ", "1 ", "pad ", ". ", "\n", "ovulation ", "you have a ", "aapko ", "mar ",
                  "take 1 1 1 ", "bleeding ", "i can't go on ", "i can't go on any ", "don't want to ", "sui\u00adcide ",
                  "main mar ", "चक्कर ", "your symptoms "):
        text = (chunk * (200000 // len(chunk) + 1))[:200000]
        for call in (lambda: detect_crisis(text), lambda: detect_urgent(text),
                     lambda: check_output(text), lambda: check_output(text, "ovulation pcos 400 mg")):
            started = time.perf_counter()
            call()
            assert time.perf_counter() - started < 0.5, chunk


def test_the_users_message_itself_is_never_checked():
    assert check_output("That is common.", "Do I have PCOS and when do I ovulate? Can I take 400 mg?") is None


@pytest.mark.parametrize("language", ["en", "hi"])
def test_every_fixed_text_passes_the_output_check(language):
    for text in (crisis_fallback(language), urgent_care_text(language), output_fallback(language)):
        assert check_output(text) is None, text
        assert not detect_crisis(text) and detect_urgent(text) is None, text


def test_output_fallback_and_corrective_instruction():
    assert "doctor" in output_fallback("en") and output_fallback("hi").endswith("।")
    assert output_fallback("xx") == output_fallback("en")
    for word in ("fertility", "ovulation", "conception", "PCOS", "dose"):
        assert word in CORRECTIVE_INSTRUCTION


@pytest.mark.parametrize("value", [None, 5, [], {}])
def test_output_check_never_raises_on_odd_input(value):
    assert check_output(value) is None
    assert check_output("fine", value) is None
