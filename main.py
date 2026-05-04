import os
import re
import asyncio
import tempfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from openai import AsyncOpenAI
from dotenv import load_dotenv

load_dotenv()

NVIDIA_API_KEY = os.getenv("NVIDIA_API_KEY", "")
NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"
DEEPSEEK_MODEL = os.getenv("DEEPSEEK_MODEL", "deepseek-ai/deepseek-r1")
WHISPER_MODEL_SIZE = os.getenv("WHISPER_MODEL", "small")

nvidia_client = AsyncOpenAI(api_key=NVIDIA_API_KEY, base_url=NVIDIA_BASE_URL)

whisper_model = None
executor = ThreadPoolExecutor(max_workers=2)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global whisper_model
    print(f"Loading Whisper '{WHISPER_MODEL_SIZE}'...")
    from faster_whisper import WhisperModel
    whisper_model = WhisperModel(WHISPER_MODEL_SIZE, device="cpu", compute_type="int8")
    print("Whisper ready.")
    Path("videos").mkdir(exist_ok=True)
    yield


app = FastAPI(lifespan=lifespan)

INTENTS = {
    1:  {"pt": "nome completo, idade ou profissão de Lúcia",               "en": "Lúcia's full name, age or occupation"},
    2:  {"pt": "relacionamento secreto com Ricardo Vasconcelos, namoravam", "en": "secret relationship with Ricardo Vasconcelos"},
    3:  {"pt": "batom vermelho no colarinho da vítima",                     "en": "red lipstick on the victim's collar"},
    4:  {"pt": "café com gosto amargo, Pensão Aurora, o que ele bebeu",     "en": "bitter coffee at Pensão Aurora, what he drank"},
    5:  {"pt": "cianeto de potássio, veneno, onde comprou",                 "en": "potassium cyanide, poison, where she bought it"},
    6:  {"pt": "por que cianeto estava junto com o café, resquícios",       "en": "why cyanide was found with coffee residue"},
    7:  {"pt": "faca de 15cm, esfaqueamento, por que usou a faca",          "en": "15cm knife, stabbing, why she used the knife"},
    8:  {"pt": "primeiro golpe no ombro direito, impedir de revidar",       "en": "first stab on right shoulder, preventing retaliation"},
    9:  {"pt": "perfuração no estômago, hemorragia, peritonite, ele morrendo", "en": "stomach perforation, hemorrhage, peritonitis, him dying"},
    10: {"pt": "não chamou socorro, escondeu faca, trocou de roupa",        "en": "didn't call for help, hid knife, changed clothes"},
    11: {"pt": "digitais na faca, sangue na blusa, confessa homicídio",     "en": "fingerprints on knife, blood on blouse, confesses murder"},
    12: {"pt": "admite envenenamento e esfaqueamento, quer advogado",       "en": "admits poisoning and stabbing, wants a lawyer"},
}

SYSTEM_PROMPT = {
    "pt": """Você é um detector de intenção para um interrogatório policial fictício.
A suspeita é Lúcia Menezes, acusada de matar Ricardo Vasconcelos.

Identifique qual das 12 perguntas abaixo o usuário está fazendo. Retorne SOMENTE o número (0-12).
0 = não corresponde a nenhuma.

{intents}

RESPONDA APENAS COM UM NÚMERO. Nada mais.""",

    "en": """You are an intent detector for a fictional police interrogation.
The suspect is Lúcia Menezes, accused of killing Ricardo Vasconcelos.

Identify which of the 12 questions below the user is asking. Return ONLY the number (0-12).
0 = does not match any.

{intents}

ANSWER WITH ONE NUMBER ONLY. Nothing else.""",
}


class IntentRequest(BaseModel):
    text: str
    language: str = "pt"


def _run_whisper(path: str, lang: str) -> str:
    segments, _ = whisper_model.transcribe(path, language=lang)
    return " ".join(s.text for s in segments).strip()


@app.post("/api/transcribe")
async def transcribe(audio: UploadFile = File(...), language: str = Form("pt")):
    with tempfile.NamedTemporaryFile(suffix=".webm", delete=False) as tmp:
        tmp.write(await audio.read())
        tmp_path = tmp.name
    try:
        lang_code = "pt" if language == "pt" else "en"
        loop = asyncio.get_event_loop()
        text = await loop.run_in_executor(executor, _run_whisper, tmp_path, lang_code)
        return {"text": text}
    finally:
        os.unlink(tmp_path)


@app.post("/api/intent")
async def detect_intent(req: IntentRequest):
    lang = req.language if req.language in ("pt", "en") else "pt"
    intents_str = "\n".join(f"{k}: {v[lang]}" for k, v in INTENTS.items())
    prompt = SYSTEM_PROMPT[lang].format(intents=intents_str)

    try:
        response = await nvidia_client.chat.completions.create(
            model=DEEPSEEK_MODEL,
            messages=[
                {"role": "system", "content": prompt},
                {"role": "user", "content": req.text},
            ],
            max_tokens=20,
            temperature=0.1,
        )
        content = response.choices[0].message.content or ""
        # Strip DeepSeek R1 thinking tags if present
        content = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()
        numbers = re.findall(r"\b(1[012]|[1-9]|0)\b", content)
        intent = int(numbers[0]) if numbers else 0
        return {"intent": intent, "text": req.text}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@app.get("/api/questions")
async def get_questions():
    """Return the 12 interrogation questions in both languages."""
    questions = {
        "pt": [
            "Seu nome completo, por favor.",
            "Qual era sua relação com Ricardo Vasconcelos?",
            "No laudo, achamos batom vermelho no colarinho dele. O mesmo que você usa.",
            "O que ele comeu ou bebeu naquela noite na Pensão Aurora?",
            "A toxicologia detectou cianeto de potássio no estômago dele. Onde você comprou o veneno?",
            "Por que o cianeto foi encontrado junto com resquícios de café, se você diz que não colocou?",
            "Depois do café, ele ainda estava vivo. Então você usou a faca – 15 cm, lâmina única. Por quê?",
            "O primeiro golpe foi no ombro direito. Você queria impedi-lo de revidar?",
            "O laudo diz que a perfuração no estômago causou hemorragia maciça e peritonite. Você viu ele morrendo?",
            "Por que não chamou socorro? E por que trocou de roupa e escondeu a faca?",
            "Suas digitais estão no cabo da faca e o sangue da vítima, na sua blusa. Você confessa o homicídio?",
            "Então você admite que envenenou e esfaqueou Ricardo Vasconcelos, causando a morte por choque hemorrágico?",
        ],
        "en": [
            "Your full name, please.",
            "What was your relationship with Ricardo Vasconcelos?",
            "The forensic report found red lipstick on his collar. The same shade you wear.",
            "What did he eat or drink that night at Pensão Aurora?",
            "Toxicology detected potassium cyanide in his stomach. Where did you buy the poison?",
            "Why was cyanide found mixed with coffee residue, if you say you didn't put anything in it?",
            "After the coffee, he was still alive. Then you used the knife — 15 cm blade. Why?",
            "The first blow was to the right shoulder. Were you trying to stop him from fighting back?",
            "The report says the stomach perforation caused massive hemorrhage and peritonitis. Did you watch him die?",
            "Why didn't you call for help? And why did you change clothes and hide the knife?",
            "Your fingerprints are on the knife handle and the victim's blood is on your blouse. Do you confess to murder?",
            "Then you admit that you poisoned and stabbed Ricardo Vasconcelos, causing death by hemorrhagic shock?",
        ],
    }
    return questions


app.mount("/static", StaticFiles(directory="static"), name="static")
app.mount("/videos", StaticFiles(directory="videos"), name="videos")


@app.get("/")
async def root():
    return FileResponse("static/index.html")
