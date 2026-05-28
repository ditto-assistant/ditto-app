---
name: Feature Recommendations Analysis
overview: A comprehensive analysis of the current Ditto stack capabilities and a prioritized list of high-impact, high-value features that would drive user retention and differentiation in the AI assistant market.
todos: []
isProject: false
---

# Ditto Stack Analysis and High-Impact Feature Recommendations

## Current Stack Summary

Ditto is a **personal AI assistant that remembers you**. Its core differentiator versus ChatGPT/Claude/Gemini is its persistent memory and knowledge graph that grows over time. The stack is:

- **Frontend**: SolidJS PWA with chat, memory dashboard, personality assessments, goals, bookmarks
- **Backend (Go)**: Multi-version API (v1-v4), Stripe billing, Firebase auth, multi-LLM support (Claude, GPT, Gemini, Llama, Mistral, etc.), agent system with research/art sub-agents, MCP server
- **Agentic Pipelines (Python)**: Knowledge graph generation, subject extraction, personality assessments, resilient background sync
- **Data Layer**: Firestore (conversations), Supabase/PostgreSQL with pgvector (knowledge graph, embeddings), Turso/SQLite (users, billing)

### Current Feature Map

| Area            | Features                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| Chat            | Multi-model, streaming, images, PDFs, audio, voice input, compose modal                                   |
| Memory          | Short-term (configurable), long-term (MLP-weighted retrieval), semantic search, external memories via MCP |
| Knowledge Graph | Auto subject extraction, network visualization, top subjects, subject search                              |
| Personality     | Big Five, MBTI, DISC assessments from conversation history                                                |
| Artifacts       | Bookmarks, goals with priorities                                                                          |
| Agents          | Research (web search + link reading), Art (image generation)                                              |
| Billing         | Free + paid tiers, token system, Stripe integration                                                       |
| Settings        | Theme, font size, model preferences, MCP servers, MCP keys                                                |

---

## High-Impact Feature Recommendations

### Tier 1: Retention Multipliers (build these first)

#### 1. Proactive Memory Nudges and Daily Check-ins

**Why it matters:** Today Ditto is passive -- it waits for the user to start a conversation. Every other AI chatbot does this. Making Ditto _reach out_ to users is the single highest-impact differentiation possible. It transforms Ditto from a tool you use into a companion that cares.

**What it looks like:**

- "You mentioned your job interview is today -- good luck! Let me know how it goes."
- "Last week you were debugging that auth issue. Did you figure it out?"
- "You've been thinking about learning Spanish -- want me to help you start?"

**Implementation approach:**

- New background pipeline in agentic-pipelines that runs daily per user
- Scans recent memories + goals for follow-up opportunities using LLM
- Stores nudges in a new `nudges` table
- Frontend shows nudge cards at the top of the chat feed or as a notification panel
- Push notifications via web push API (PWA already supports service workers)
- Respects user preferences (frequency, quiet hours, opt-out)

**Leverages:** Knowledge graph, goals system, personality data, background job infrastructure (Cloud Run jobs already exist)

---

#### 2. Conversation Sessions as a First-Class Feature

**Why it matters:** The current UX is one continuous conversation stream. Users can't organize thoughts by topic. Sessions exist in the v3 API (`/api/v3/users/{user_id}/sessions`) but aren't prominently surfaced. Making named, switchable conversation threads a core UX pattern would dramatically improve organization and make Ditto usable for multiple areas of life simultaneously.

**What it looks like:**

- Sidebar or tab bar with named sessions: "Work Project", "Health Goals", "Travel Planning", "Daily Journal"
- Each session has its own conversation history but shares the global memory/knowledge graph
- Auto-suggest new sessions when topic shifts detected
- Session-specific memory context (prioritize memories relevant to session topic)
- Pin/archive/search across sessions

**Implementation approach:**

- Extend the existing session model with user-facing names, icons, pinning
- Update `HomeScreen` with a session switcher (sidebar on desktop, bottom sheet on mobile)
- Memory retrieval already supports context -- bias toward session-relevant memories
- Backend: minor session CRUD enhancements (already have GET/PATCH/DELETE)

**Leverages:** Existing v3 sessions API, knowledge graph subjects for auto-categorization

---

#### 3. Weekly Reflection Reports

**Why it matters:** This is "free" value generated from data you already have. Users get a personalized summary of their week without doing anything. It creates a reason to open the app even when they don't have a question. It also makes the memory/knowledge graph tangible and visible.

**What it looks like:**

- Auto-generated every Sunday (or user-configurable day)
- Summarizes: topics discussed, decisions made, goals progress, mood/sentiment trends, new subjects in knowledge graph
- "This week you focused on: career planning (5 conversations), cooking (3 conversations), your trip to Japan (2 conversations)"
- "You made progress on: Learning React (completed tutorial), Fitness goal (3 gym sessions mentioned)"
- Viewable as a beautiful card in the chat or a dedicated "Reflections" tab

**Implementation approach:**

- New pipeline in agentic-pipelines (similar architecture to personality assessment)
- Cloud Run job scheduled weekly per active user
- LLM summarizes the week's memory pairs grouped by subject
- Compare against active goals for progress tracking
- Store in a new `reflections` table, surface in frontend as cards
- Could also do monthly/quarterly deeper reflections

**Leverages:** Knowledge graph subjects, goals system, memory pairs, personality data, existing Cloud Run job infrastructure

---

### Tier 2: Engagement Deepeners

#### 4. Real-Time Voice Conversations

**Why it matters:** Voice is the most natural interface. ChatGPT's voice mode drove massive engagement. Ditto with voice + memory would be uniquely powerful -- imagine talking to an AI that actually remembers previous voice conversations.

**What it looks like:**

- Tap-to-talk or continuous voice mode
- Real-time speech-to-text, LLM processing, text-to-speech response
- Works on mobile and desktop
- Voice conversations get the same memory treatment as text

**Implementation approach:**

- Already have ElevenLabs TTS integration (`pkg/services/elevenlabs/`)
- Already have audio upload support in the frontend
- Need: real-time STT (Whisper API or Deepgram)
- WebSocket or WebRTC connection for low-latency audio streaming
- Frontend: voice mode overlay (similar to phone call UI)

**Leverages:** Existing ElevenLabs integration, existing audio handling, existing read-aloud feature

---

#### 5. Memory Timeline / Life Journal

**Why it matters:** Turns Ditto into a life documentation tool. Users can scroll through their history organized chronologically with auto-generated titles and summaries. "On this day" features create nostalgia and re-engagement.

**What it looks like:**

- Chronological timeline view of memories grouped by day/week/month
- Auto-generated day summaries
- "On this day last year..." prompts
- Milestone markers (first conversation about a topic, goal achieved, etc.)
- Search and filter by date range, subject, or keyword

**Implementation approach:**

- Frontend: new "Timeline" screen/tab
- Backend: new endpoint that returns memory pairs grouped by time period with summaries
- Summaries could be generated lazily and cached
- "On this day" powered by simple date matching on existing memory pairs

**Leverages:** Memory pairs with timestamps, subject links, existing search infrastructure

---

#### 6. Smart Reminders and Action Item Extraction

**Why it matters:** Users naturally mention things they want to do in conversation. Extracting these and reminding users creates immense practical value and daily engagement.

**What it looks like:**

- Ditto detects: "I need to call my dentist", "I should finish that report by Friday", "Remind me to buy milk"
- Shows extracted action items in a dedicated view (or integrated with existing goals)
- Sends reminders at appropriate times
- Users can snooze, complete, or dismiss

**Implementation approach:**

- LLM-based action item extraction during the sync pipeline
- New `reminders` table with due dates, status, linked memory pair
- Push notifications via web push (PWA)
- Frontend: reminders panel or enhancement to existing goals system
- Could start simple (explicit "remind me" triggers) and expand to implicit detection

**Leverages:** Existing goals system, knowledge graph pipeline, Cloud Run jobs for scheduled delivery

---

### Tier 3: Growth and Differentiation

#### 7. Shareable Memory Snapshots

**Why it matters:** Social sharing drives organic growth. Let users share interesting insights, personality results, or knowledge graph visualizations.

**What it looks like:**

- "Share my personality profile" generates a beautiful card image
- "Share my knowledge graph" creates an interactive public view
- Share individual insights or conversation summaries (sanitized)
- Public profile page: "See what I've been exploring with Ditto"

**Implementation approach:**

- Server-side image generation for share cards (or client-side canvas)
- Public routes for shared content with privacy controls
- User controls what's shareable

---

#### 8. Native Integrations Hub (Calendar, Notes, Email)

**Why it matters:** MCP is powerful but requires technical setup. Pre-built integrations with popular tools would make Ditto contextually aware of your entire digital life without setup friction.

**What it looks like:**

- Connect Google Calendar: Ditto knows your schedule, can prep you for meetings
- Connect Notes (Apple Notes, Notion): Ditto can reference and create notes
- Connect Email: Ditto can draft replies based on your communication style (from personality data)

**Implementation approach:**

- OAuth integrations on the backend
- Periodic sync of external data into external_memories table (infrastructure already exists from the recent migration `20260218000001_external_memories.sql`)
- Frontend: integrations settings page

**Leverages:** External memories infrastructure (just added), MCP architecture, OAuth server (already exists)

---

#### 9. Collaborative / Shared Memory Spaces

**Why it matters:** Expands from single-user to multi-user. Couples, families, teams can have a shared Ditto that remembers group context.

**What it looks like:**

- Create a "shared space" and invite others
- Shared knowledge graph built from all participants' conversations
- Great for: couples tracking shared goals, teams building shared knowledge, family memories

**Implementation approach:**

- New `spaces` and `space_members` tables
- Space-scoped memory retrieval
- Invitation system
- Privacy controls (what memories are shared vs. private)

---

## Recommended Priority Order

```
Phase 1 (Next 4-6 weeks) - Retention Core
  1. Conversation Sessions (low effort, high UX impact)
  2. Weekly Reflection Reports (leverages existing infra)
  3. Proactive Nudges - MVP (explicit follow-ups on goals/mentions)

Phase 2 (Next 2-3 months) - Engagement
  4. Smart Reminders (action item extraction)
  5. Memory Timeline
  6. Voice Mode

Phase 3 (3-6 months) - Growth
  7. Shareable Memory Snapshots
  8. Native Integrations Hub
  9. Collaborative Spaces
```

## Key Insight

Ditto's moat is **memory that compounds over time**. Every feature should reinforce this loop: the more you use Ditto, the more it knows, the more valuable it becomes, the harder it is to leave. The Tier 1 features (nudges, sessions, reflections) all strengthen this flywheel by making memory _visible_ and _proactive_ rather than something that silently happens in the background.
