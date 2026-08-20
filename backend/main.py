import os
import json
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from dotenv import load_dotenv
from google import genai
from google.genai import types

load_dotenv()

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

# In-memory conversation store (per session_id)
conversations: dict[str, list] = {}


class ChatRequest(BaseModel):
    message: str
    session_id: str = "default"


@app.get("/")
def root():
    return {"status": "AI Chat backend running"}


@app.post("/chat")
def chat(request: ChatRequest):
    history = conversations.get(request.session_id, [])
    history.append(types.Content(role="user", parts=[types.Part(text=request.message)]))

    def event_stream():
        full_reply = ""
        try:
            stream = client.models.generate_content_stream(
                model="gemini-2.5-flash",
                contents=history,
            )

            for chunk in stream:
                if chunk.text:
                    full_reply += chunk.text
                    yield f"data: {json.dumps({'token': chunk.text})}\n\n"

            # Gemini expects role "model" for assistant turns
            history.append(types.Content(role="model", parts=[types.Part(text=full_reply)]))
            conversations[request.session_id] = history

            yield f"data: {json.dumps({'done': True})}\n\n"

        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@app.post("/reset")
def reset(session_id: str = "default"):
    conversations.pop(session_id, None)
    return {"status": "cleared"}