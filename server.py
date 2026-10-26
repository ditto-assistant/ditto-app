import os
import random
from datetime import datetime
from flask import Flask, send_from_directory, jsonify, request

app = Flask(__name__)
PORT = int(os.environ.get("PORT", 8080))

# --- Serve frontend ---
@app.route("/")
def index():
    return send_from_directory(".", "index.html")

@app.route("/<path:path>")
def static_files(path):
    if os.path.isfile(path):
        return send_from_directory(".", path)
    return "Not found", 404

# --- API routes ---
@app.route("/api/health")
def health():
    return jsonify({"status": "ok"})

@app.route("/api/greeting")
def greeting():
    return jsonify({"reply": "Hi! I'm Ditto Bot 👋 Ask me anything — type \"help\" to see what I can do."})

BOT_REPLIES = [
    "Interesting — tell me more!",
    "Got it. Anything else on your mind?",
    "That's a good point. Here's my take: keep it simple. 🙂",
    "Noted! I'll remember that.",
    "Hmm, sounds like a plan. Want me to help with it?",
]

def bot_reply(text: str) -> str:
    t = text.lower().strip()
    if t in ("help", "/help"):
        return "I can chat with you! Try:\n• \"hi\" — greet me\n• \"time\" — current time\n• \"joke\" — a quick joke\n• anything else — I'll improvise."
    if t in ("hi", "hello", "hey"):
        return "Hey there! 👋 How can I help?"
    if "time" in t:
        return f"It's {datetime.now().strftime('%H:%M')} right now. ⏰"
    if "joke" in t:
        return "Why do programmers prefer dark mode? Because light attracts bugs. 🐛"
    if "how are you" in t:
        return "Running great, thanks for asking! How about you?"
    return random.choice(BOT_REPLIES)

@app.route("/api/chat", methods=["POST"])
def chat():
    data = request.get_json(silent=True) or {}
    text = str(data.get("text", "")).strip()
    if not text:
        return jsonify({"error": "empty message"}), 400
    # Small delay so the typing indicator is visible, like real Telegram.
    import time
    time.sleep(1.2)
    return jsonify({"reply": bot_reply(text)})

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=PORT)
