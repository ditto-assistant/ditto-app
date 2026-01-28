#!/usr/bin/env python3
"""
QA Feature Template Generator for Ditto App

This script generates a comprehensive Excel spreadsheet for QA testing
all major and minor features of the ditto-app.

Usage:
    python scripts/generate_qa_template.py

Output:
    docs/qa_feature_template.xlsx
"""

import pandas as pd
from pathlib import Path

# Define all features discovered from codebase analysis
QA_FEATURES = [
    # ==========================================
    # 1. Authentication and Account Management
    # ==========================================
    {
        "Feature Category": "Authentication",
        "Feature Name": "Email/Password Login",
        "Description": "User can log in with email and password",
        "Test Steps": "1. Navigate to /login\n2. Enter valid email/password\n3. Click Sign In",
        "Expected Result": "User is authenticated and redirected to home screen",
        "Priority": "Critical",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Authentication",
        "Feature Name": "Google Sign-In",
        "Description": "User can sign in with Google OAuth",
        "Test Steps": "1. Navigate to /login\n2. Click 'Continue with Google'\n3. Complete Google OAuth flow",
        "Expected Result": "User is authenticated via Google and redirected to home",
        "Priority": "Critical",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Authentication",
        "Feature Name": "Create Account",
        "Description": "New user can create an account with email",
        "Test Steps": "1. Click 'Create one here'\n2. Fill first/last name, email, password\n3. Submit and verify email",
        "Expected Result": "Account created, verification email sent, TOS shown",
        "Priority": "Critical",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Authentication",
        "Feature Name": "Email Verification",
        "Description": "Unverified users cannot access the app",
        "Test Steps": "1. Create account\n2. Try to sign in without verifying\n3. Check verification message",
        "Expected Result": "User sees 'Please verify your email' message with resend option",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Authentication",
        "Feature Name": "Resend Verification Email",
        "Description": "User can request a new verification email",
        "Test Steps": "1. Sign in with unverified email\n2. Click 'Resend Verification Email'",
        "Expected Result": "New verification email is sent, success message shown",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Authentication",
        "Feature Name": "Password Reset",
        "Description": "User can reset forgotten password",
        "Test Steps": "1. Click 'Forgot your password?'\n2. Enter email\n3. Click 'Send Reset Email'",
        "Expected Result": "Password reset email is sent, confirmation shown",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Authentication",
        "Feature Name": "Logout",
        "Description": "User can log out of the application",
        "Test Steps": "1. Open Settings\n2. Click 'Log Out' button",
        "Expected Result": "User is signed out and redirected to login page",
        "Priority": "Critical",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Authentication",
        "Feature Name": "Terms of Service Dialog",
        "Description": "New users must accept TOS before using app",
        "Test Steps": "1. Create new account or first Google sign-in\n2. Verify TOS dialog appears\n3. Accept or decline",
        "Expected Result": "TOS dialog shown, user can read and accept/decline",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Account Management",
        "Feature Name": "Edit Profile Name",
        "Description": "User can edit their first and last name",
        "Test Steps": "1. Open Settings > Account\n2. Click edit icon next to name\n3. Update names and save",
        "Expected Result": "Name is updated and displayed correctly",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Account Management",
        "Feature Name": "Delete Account",
        "Description": "User can permanently delete their account",
        "Test Steps": "1. Open Settings > Danger Zone\n2. Click 'DELETE ACCOUNT'\n3. Confirm deletion",
        "Expected Result": "Account and all data deleted, user signed out",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Account Management",
        "Feature Name": "Re-authentication for Deletion",
        "Description": "Recent login required for account deletion",
        "Test Steps": "1. Wait >5 minutes after login\n2. Try to delete account",
        "Expected Result": "User prompted to sign out and sign in again",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 2. Chat/Messaging Core
    # ==========================================
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Send Text Message",
        "Description": "User can send a text message to Ditto",
        "Test Steps": "1. Type message in input field\n2. Press Enter or click Send button",
        "Expected Result": "Message appears in chat, Ditto responds",
        "Priority": "Critical",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Streaming Response",
        "Description": "Ditto's response streams in real-time",
        "Test Steps": "1. Send a message\n2. Observe response appearing",
        "Expected Result": "Text appears progressively, not all at once",
        "Priority": "Critical",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Stop Generation",
        "Description": "User can stop response generation mid-stream",
        "Test Steps": "1. Send a message\n2. While streaming, click Stop button",
        "Expected Result": "Response stops, partial text remains visible",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Message History Pagination",
        "Description": "Older messages load when scrolling up",
        "Test Steps": "1. Have many messages in history\n2. Scroll to top of chat",
        "Expected Result": "Loading indicator appears, older messages load",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Auto-scroll During Streaming",
        "Description": "Chat auto-scrolls as new content appears",
        "Test Steps": "1. Be at bottom of chat\n2. Send message and observe streaming",
        "Expected Result": "View stays at bottom as response streams",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Manual Scroll Interrupts Auto-scroll",
        "Description": "Scrolling up stops auto-scroll behavior",
        "Test Steps": "1. During streaming, scroll up manually",
        "Expected Result": "Auto-scroll stops, user can read older content",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Scroll to Bottom Button",
        "Description": "Button appears when scrolled away from bottom",
        "Test Steps": "1. Scroll up in chat\n2. Click scroll-to-bottom button",
        "Expected Result": "Button appears, clicking scrolls to latest message",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Copy Message",
        "Description": "User can copy message content to clipboard",
        "Test Steps": "1. Find a message\n2. Click copy button in message actions",
        "Expected Result": "Message text copied, toast confirmation shown",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Delete Message",
        "Description": "User can delete a message pair",
        "Test Steps": "1. Find a message\n2. Click delete button\n3. Confirm deletion",
        "Expected Result": "Message pair removed from history",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Compose Modal (Expanded Editor)",
        "Description": "User can expand message input to full screen",
        "Test Steps": "1. Click expand button on message input\n2. Type in expanded modal\n3. Send message",
        "Expected Result": "Modal opens, message can be composed and sent",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Keyboard Shortcuts",
        "Description": "Enter sends, Shift+Enter adds newline",
        "Test Steps": "1. Type message, press Enter\n2. Type message, press Shift+Enter, then Enter",
        "Expected Result": "Enter sends; Shift+Enter adds line break",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Compose Modal Keyboard Shortcut",
        "Description": "Cmd/Ctrl+Enter sends from compose modal",
        "Test Steps": "1. Open compose modal\n2. Type message\n3. Press Cmd+Enter (Mac) or Ctrl+Enter (Windows)",
        "Expected Result": "Message sends and modal closes",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Empty State",
        "Description": "Appropriate message shown when no chat history",
        "Test Steps": "1. New user or cleared history\n2. View chat area",
        "Expected Result": "Shows 'No messages yet. Start a conversation!'",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Typing Indicator",
        "Description": "Indicator shown while waiting for response",
        "Test Steps": "1. Send message\n2. Observe indicator before response starts",
        "Expected Result": "Typing indicator animation displayed",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Chat/Messaging",
        "Feature Name": "Message Timestamps",
        "Description": "Messages show relative or absolute time",
        "Test Steps": "1. View messages from today and older",
        "Expected Result": "Timestamps formatted appropriately (e.g., '2:30 PM' or 'Jan 5')",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 3. Attachments and Media Upload
    # ==========================================
    {
        "Feature Category": "Attachments",
        "Feature Name": "Image Upload from Gallery",
        "Description": "User can attach images from device",
        "Test Steps": "1. Click paperclip > Photo\n2. Select image(s)\n3. Send message",
        "Expected Result": "Images attached, uploaded, and sent with message",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Attachments",
        "Feature Name": "Image Paste",
        "Description": "User can paste images from clipboard",
        "Test Steps": "1. Copy an image\n2. Paste into message input area",
        "Expected Result": "Image appears as attachment preview",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Attachments",
        "Feature Name": "Camera Capture",
        "Description": "User can take photo with camera",
        "Test Steps": "1. Click camera button\n2. Take photo\n3. Photo added as attachment",
        "Expected Result": "Camera opens, photo captured and attached",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Attachments",
        "Feature Name": "Camera Front/Back Switch",
        "Description": "User can switch between camera faces",
        "Test Steps": "1. Open camera\n2. Click flip camera button",
        "Expected Result": "Camera switches between front and back",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Attachments",
        "Feature Name": "Camera Pinch Zoom",
        "Description": "User can zoom with pinch gesture in camera",
        "Test Steps": "1. Open camera on mobile\n2. Pinch to zoom in/out",
        "Expected Result": "Camera zooms, indicator shows zoom level",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Attachments",
        "Feature Name": "PDF Upload",
        "Description": "User can attach PDF documents",
        "Test Steps": "1. Click paperclip > PDF\n2. Select PDF file\n3. Send message",
        "Expected Result": "PDF attached, uploaded, Ditto can read content",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Attachments",
        "Feature Name": "Audio Upload",
        "Description": "User can attach audio files",
        "Test Steps": "1. Click paperclip > Audio\n2. Select audio file\n3. Send message",
        "Expected Result": "Audio attached, uploaded, Ditto can transcribe/process",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Attachments",
        "Feature Name": "Multiple File Upload",
        "Description": "User can attach multiple files at once",
        "Test Steps": "1. Select multiple images/files\n2. Send message",
        "Expected Result": "All files uploaded with progress indicator",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Attachments",
        "Feature Name": "Upload Progress Indicator",
        "Description": "Progress shown during file upload",
        "Test Steps": "1. Attach large file(s)\n2. Observe upload progress",
        "Expected Result": "Progress bar and file count shown during upload",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Attachments",
        "Feature Name": "Remove Attachment Before Send",
        "Description": "User can remove attached file before sending",
        "Test Steps": "1. Attach file\n2. Click X on attachment preview",
        "Expected Result": "Attachment removed from pending message",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Attachments",
        "Feature Name": "File Size Validation",
        "Description": "Large files are rejected with error",
        "Test Steps": "1. Try to attach file exceeding size limit",
        "Expected Result": "Error message shown, file not attached",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Attachments",
        "Feature Name": "Attachment-Only Message",
        "Description": "Can send attachments without text",
        "Test Steps": "1. Attach file without typing text\n2. Send",
        "Expected Result": "Message sent with default text about attachments",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 4. Memory System
    # ==========================================
    {
        "Feature Category": "Memory System",
        "Feature Name": "Open Memories Dashboard",
        "Description": "User can access memories from top bar",
        "Test Steps": "1. Click brain icon in top bar",
        "Expected Result": "Memories dashboard/sidebar opens",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory System",
        "Feature Name": "Memory Network Visualization",
        "Description": "Interactive graph showing memory connections",
        "Test Steps": "1. Open memories\n2. View graph visualization\n3. Interact with nodes",
        "Expected Result": "Graph displays with nodes/edges, nodes are clickable",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory System",
        "Feature Name": "Memory Search",
        "Description": "User can search memories by keyword",
        "Test Steps": "1. Open memories\n2. Enter search term\n3. View results",
        "Expected Result": "Relevant memories displayed in graph/list",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory System",
        "Feature Name": "Top Subjects Display",
        "Description": "Shows most frequent conversation topics",
        "Test Steps": "1. Open memories\n2. View top subjects list",
        "Expected Result": "Subjects shown with memory counts",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory System",
        "Feature Name": "Subject Click to Search",
        "Description": "Clicking subject searches related memories",
        "Test Steps": "1. Click on a subject in the list",
        "Expected Result": "Graph updates to show memories for that subject",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory System",
        "Feature Name": "View Memory from Message",
        "Description": "Show related memories for a specific message",
        "Test Steps": "1. Find a message\n2. Click network/memory icon",
        "Expected Result": "Memory network for that conversation shown",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory System",
        "Feature Name": "Memory Node Details",
        "Description": "View full details of a memory",
        "Test Steps": "1. Click on a memory node in graph",
        "Expected Result": "Memory details modal/view opens with full content",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory System",
        "Feature Name": "Memory Sync Indicator",
        "Description": "Shows when memories are being synced",
        "Test Steps": "1. Send message\n2. Observe sync indicator on response",
        "Expected Result": "Sync indicator appears briefly after response",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory System",
        "Feature Name": "Widescreen Sidebar",
        "Description": "Memory sidebar on wide screens",
        "Test Steps": "1. Use app on widescreen (>1280px)\n2. Toggle sidebar views",
        "Expected Result": "Sidebar shows subjects/graph/chats views",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory System",
        "Feature Name": "Sidebar Resize",
        "Description": "User can resize widescreen sidebar",
        "Test Steps": "1. Drag resize handle on sidebar",
        "Expected Result": "Sidebar width adjusts within constraints",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory System",
        "Feature Name": "Sidebar Collapse",
        "Description": "User can collapse widescreen sidebar",
        "Test Steps": "1. Click collapse button on sidebar",
        "Expected Result": "Sidebar collapses, more space for chat",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 5. Personality Assessments
    # ==========================================
    {
        "Feature Category": "Personality",
        "Feature Name": "Open Personality Modal",
        "Description": "Access personality assessments from top bar",
        "Test Steps": "1. Click person/check icon in top bar",
        "Expected Result": "Personality assessment modal opens",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Personality",
        "Feature Name": "Big Five Results",
        "Description": "View Big Five personality assessment",
        "Test Steps": "1. Open personality\n2. View/expand Big Five card",
        "Expected Result": "Pentagon chart and dimension scores displayed",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Personality",
        "Feature Name": "MBTI Results",
        "Description": "View MBTI personality type",
        "Test Steps": "1. Open personality\n2. View/expand MBTI card",
        "Expected Result": "Personality type and dimension details shown",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Personality",
        "Feature Name": "DISC Results",
        "Description": "View DISC assessment results",
        "Test Steps": "1. Open personality\n2. View/expand DISC card",
        "Expected Result": "DISC profile with primary/secondary styles shown",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Personality",
        "Feature Name": "Trigger Personality Sync",
        "Description": "Request updated personality analysis",
        "Test Steps": "1. Open personality\n2. Click 'Update' button",
        "Expected Result": "Sync starts, progress indicator shown",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Personality",
        "Feature Name": "Minimum Messages Required",
        "Description": "Need 30+ messages for personality analysis",
        "Test Steps": "1. New user with <30 messages\n2. Try to trigger sync",
        "Expected Result": "Message shows how many more conversations needed",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Personality",
        "Feature Name": "Rate Limiting",
        "Description": "Can only sync once per 24 hours",
        "Test Steps": "1. Trigger sync\n2. Try to sync again immediately",
        "Expected Result": "Shows hours until next sync available",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Personality",
        "Feature Name": "View Full Assessment Details",
        "Description": "Expand to see detailed analysis",
        "Test Steps": "1. Click 'View Full Details' on assessment card",
        "Expected Result": "Detailed view with all dimensions and explanations",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Personality",
        "Feature Name": "Info Modal",
        "Description": "Learn how Ditto understands personality",
        "Test Steps": "1. Click info icon in personality modal",
        "Expected Result": "Modal explains how personality is derived",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 6. Model Preferences
    # ==========================================
    {
        "Feature Category": "Model Preferences",
        "Feature Name": "Open Model Selection",
        "Description": "Access model preferences from settings",
        "Test Steps": "1. Open Settings > Models tab",
        "Expected Result": "Model selection interface displayed",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Model Preferences",
        "Feature Name": "View Available Models",
        "Description": "See list of available AI models",
        "Test Steps": "1. Open model preferences\n2. Browse model cards",
        "Expected Result": "Models displayed with names, descriptions, pricing",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Model Preferences",
        "Feature Name": "Select Model",
        "Description": "User can choose preferred AI model",
        "Test Steps": "1. Click on a model card\n2. Confirm selection",
        "Expected Result": "Model selected and shown in bottom bar",
        "Priority": "Critical",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Model Preferences",
        "Feature Name": "Filter by Speed",
        "Description": "Filter models by response speed",
        "Test Steps": "1. Use speed filter option",
        "Expected Result": "Model list filtered by speed category",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Model Preferences",
        "Feature Name": "Filter by Pricing",
        "Description": "Filter models by cost tier",
        "Test Steps": "1. Use pricing filter option",
        "Expected Result": "Model list filtered by price tier",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Model Preferences",
        "Feature Name": "Filter by Vendor",
        "Description": "Filter models by provider/vendor",
        "Test Steps": "1. Use vendor filter option",
        "Expected Result": "Model list filtered by vendor (OpenAI, Anthropic, etc.)",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Model Preferences",
        "Feature Name": "Filter by Image Support",
        "Description": "Show only vision-capable models",
        "Test Steps": "1. Enable image support filter",
        "Expected Result": "Only multimodal models shown",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Model Preferences",
        "Feature Name": "Reset Filters",
        "Description": "Clear all applied filters",
        "Test Steps": "1. Apply filters\n2. Click reset/clear filters",
        "Expected Result": "All filters cleared, full model list shown",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Model Preferences",
        "Feature Name": "Selected Model Display",
        "Description": "Current model shown in persistent bar",
        "Test Steps": "1. View bottom of model preferences",
        "Expected Result": "Selected model displayed with details",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 7. Memory Controls
    # ==========================================
    {
        "Feature Category": "Memory Controls",
        "Feature Name": "Open Memory Settings",
        "Description": "Access memory controls from settings",
        "Test Steps": "1. Open Settings > Memory tab",
        "Expected Result": "Memory control interface displayed",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory Controls",
        "Feature Name": "Adjust Short-Term Memory",
        "Description": "Change number of recent messages used",
        "Test Steps": "1. Drag short-term memory slider",
        "Expected Result": "Value updates, visualization reflects change",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory Controls",
        "Feature Name": "Adjust Long-Term Memory Level 1",
        "Description": "Change first level of memory retrieval",
        "Test Steps": "1. Drag long-term memory level 1 slider",
        "Expected Result": "Value updates, visualization reflects change",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory Controls",
        "Feature Name": "Adjust Long-Term Memory Level 2",
        "Description": "Change second level of memory retrieval",
        "Test Steps": "1. Drag long-term memory level 2 slider",
        "Expected Result": "Value updates, visualization reflects change",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory Controls",
        "Feature Name": "Memory Visualization",
        "Description": "Visual representation of memory structure",
        "Test Steps": "1. View memory visualization diagram\n2. Adjust sliders and observe",
        "Expected Result": "Diagram updates to reflect current settings",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory Controls",
        "Feature Name": "Subscription Lock",
        "Description": "Memory controls locked for free users",
        "Test Steps": "1. Free user opens Memory tab",
        "Expected Result": "Upgrade prompt shown, controls disabled",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Memory Controls",
        "Feature Name": "Info Tooltips",
        "Description": "Help text for memory settings",
        "Test Steps": "1. Click info icon on memory sliders",
        "Expected Result": "Explanation popup appears",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 8. Read Aloud / Text-to-Speech
    # ==========================================
    {
        "Feature Category": "Read Aloud",
        "Feature Name": "Play Message Audio",
        "Description": "Listen to message read aloud",
        "Test Steps": "1. Click read aloud button on a message",
        "Expected Result": "Audio starts playing, controls appear",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Read Aloud",
        "Feature Name": "Pause/Resume Playback",
        "Description": "Pause and resume audio playback",
        "Test Steps": "1. While playing, click pause\n2. Click play to resume",
        "Expected Result": "Audio pauses and resumes at same position",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Read Aloud",
        "Feature Name": "Stop Playback",
        "Description": "Stop audio and clear player",
        "Test Steps": "1. While playing, click stop button",
        "Expected Result": "Audio stops, controls disappear",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Read Aloud",
        "Feature Name": "Seek Audio",
        "Description": "Jump to different position in audio",
        "Test Steps": "1. Drag progress bar slider",
        "Expected Result": "Playback jumps to selected position",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Read Aloud",
        "Feature Name": "Rewind/Forward",
        "Description": "Skip backward or forward in audio",
        "Test Steps": "1. Click rewind/forward buttons",
        "Expected Result": "Audio skips by configured seconds",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Read Aloud",
        "Feature Name": "Audio Controls Overlay",
        "Description": "Persistent audio controls above input",
        "Test Steps": "1. Start playing audio\n2. Observe controls above message input",
        "Expected Result": "Audio controls shown with progress, time, buttons",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Read Aloud",
        "Feature Name": "Play User Message",
        "Description": "Read aloud user's own message",
        "Test Steps": "1. Click read aloud on user message",
        "Expected Result": "User's message is read aloud",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 9. Media Viewer
    # ==========================================
    {
        "Feature Category": "Media Viewer",
        "Feature Name": "Open Image Preview",
        "Description": "View image in fullscreen viewer",
        "Test Steps": "1. Click on an image in chat",
        "Expected Result": "Image viewer modal opens",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Media Viewer",
        "Feature Name": "Image Zoom Buttons",
        "Description": "Zoom in/out with button controls",
        "Test Steps": "1. Open image viewer\n2. Click zoom in/out buttons",
        "Expected Result": "Image zooms in or out",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Media Viewer",
        "Feature Name": "Image Pinch Zoom",
        "Description": "Zoom with pinch gesture on mobile",
        "Test Steps": "1. Open image viewer on mobile\n2. Pinch to zoom",
        "Expected Result": "Image zooms with gesture",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Media Viewer",
        "Feature Name": "Image Pan",
        "Description": "Drag to pan zoomed image",
        "Test Steps": "1. Zoom in on image\n2. Drag to pan",
        "Expected Result": "Image pans within viewport",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Media Viewer",
        "Feature Name": "Reset Image View",
        "Description": "Reset zoom and position",
        "Test Steps": "1. Zoom and pan image\n2. Click reset button or double-click",
        "Expected Result": "Image returns to fit-to-screen",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Media Viewer",
        "Feature Name": "Download Media",
        "Description": "Download image/file from viewer",
        "Test Steps": "1. Open media viewer\n2. Click download button",
        "Expected Result": "File opens in new tab for download",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Media Viewer",
        "Feature Name": "PDF Preview",
        "Description": "View PDF in embedded viewer",
        "Test Steps": "1. Click on PDF attachment in chat",
        "Expected Result": "PDF viewer opens with document",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Media Viewer",
        "Feature Name": "Audio Player",
        "Description": "Play attached audio files",
        "Test Steps": "1. Click on audio attachment in chat",
        "Expected Result": "Audio player with play/pause, seek, time display",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Media Viewer",
        "Feature Name": "Toggle Controls Visibility",
        "Description": "Show/hide viewer controls",
        "Test Steps": "1. Tap/click on image in viewer",
        "Expected Result": "Controls toggle visibility",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 10. Subscription and Billing
    # ==========================================
    {
        "Feature Category": "Subscription",
        "Feature Name": "View Current Plan",
        "Description": "See subscription status and plan name",
        "Test Steps": "1. Open Settings > Account tab",
        "Expected Result": "Current plan displayed with badge",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Subscription",
        "Feature Name": "View Token Balance",
        "Description": "See current token balance",
        "Test Steps": "1. Open Settings > Account tab",
        "Expected Result": "Token balance displayed",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Subscription",
        "Feature Name": "Subscribe to Plan",
        "Description": "Free user can subscribe to paid plan",
        "Test Steps": "1. View subscription options\n2. Select plan\n3. Complete checkout",
        "Expected Result": "Redirected to Stripe, subscription activated",
        "Priority": "Critical",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Subscription",
        "Feature Name": "Monthly/Yearly Toggle",
        "Description": "Switch between billing intervals",
        "Test Steps": "1. Toggle monthly/yearly switch",
        "Expected Result": "Prices update to show monthly or yearly rates",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Subscription",
        "Feature Name": "Manage Subscription",
        "Description": "Access Stripe billing portal",
        "Test Steps": "1. Subscribed user clicks 'Manage Subscription'",
        "Expected Result": "Redirected to Stripe portal",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Subscription",
        "Feature Name": "Buy Tokens",
        "Description": "Purchase additional tokens",
        "Test Steps": "1. Click 'Buy Tokens'\n2. Select amount\n3. Complete checkout",
        "Expected Result": "Token checkout flow, tokens added to balance",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Subscription",
        "Feature Name": "Token Purchase Success",
        "Description": "Confirmation after successful purchase",
        "Test Steps": "1. Complete token purchase",
        "Expected Result": "Success screen shown with confirmation",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Subscription",
        "Feature Name": "Out of Tokens",
        "Description": "Prompt when token balance is zero",
        "Test Steps": "1. Use all tokens\n2. Try to send message",
        "Expected Result": "Subscription/token purchase prompt shown",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Subscription",
        "Feature Name": "Subscription Cancellation Notice",
        "Description": "Show end date for cancelled subscription",
        "Test Steps": "1. Cancel subscription\n2. View account settings",
        "Expected Result": "Shows subscription end date",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 11. Settings and Preferences
    # ==========================================
    {
        "Feature Category": "Settings",
        "Feature Name": "Open Settings Modal",
        "Description": "Access settings from top bar",
        "Test Steps": "1. Click gear/settings icon in top bar",
        "Expected Result": "Settings modal opens",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Settings",
        "Feature Name": "Theme Toggle",
        "Description": "Switch between light/dark/system theme",
        "Test Steps": "1. Open Settings\n2. Click theme toggle",
        "Expected Result": "Theme changes immediately",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Settings",
        "Feature Name": "Font Size - Small",
        "Description": "Set font size to small",
        "Test Steps": "1. Open Settings\n2. Click 'Small' font option",
        "Expected Result": "Chat text becomes smaller",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Settings",
        "Feature Name": "Font Size - Medium",
        "Description": "Set font size to medium (default)",
        "Test Steps": "1. Open Settings\n2. Click 'Medium' font option",
        "Expected Result": "Chat text uses default size",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Settings",
        "Feature Name": "Font Size - Large",
        "Description": "Set font size to large",
        "Test Steps": "1. Open Settings\n2. Click 'Large' font option",
        "Expected Result": "Chat text becomes larger",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Settings",
        "Feature Name": "Tab Navigation",
        "Description": "Switch between settings tabs",
        "Test Steps": "1. Click different tabs (Account, Models, Memory, Danger)",
        "Expected Result": "Tab content switches correctly",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Settings",
        "Feature Name": "Tab Persistence",
        "Description": "Remember last opened tab",
        "Test Steps": "1. Open Settings\n2. Go to Models tab\n3. Close and reopen Settings",
        "Expected Result": "Opens to Models tab",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Settings",
        "Feature Name": "Version Number Link",
        "Description": "Click version to see What's New",
        "Test Steps": "1. Click version number at bottom of Settings",
        "Expected Result": "What's New modal opens for current version",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 12. UI/UX Features
    # ==========================================
    {
        "Feature Category": "UI/UX",
        "Feature Name": "What's New Modal",
        "Description": "Release notes for new version",
        "Test Steps": "1. After app update, observe modal\n2. Or click version in settings",
        "Expected Result": "Modal shows new features for version",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "UI/UX",
        "Feature Name": "Update Notification",
        "Description": "Prompt to refresh for new version",
        "Test Steps": "1. When update available, observe notification",
        "Expected Result": "Notification shown with refresh option",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "UI/UX",
        "Feature Name": "Modal Drag/Resize",
        "Description": "Modals can be dragged and resized",
        "Test Steps": "1. Open a modal\n2. Drag header to move\n3. Drag edges to resize",
        "Expected Result": "Modal moves and resizes",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "UI/UX",
        "Feature Name": "Toast Notifications",
        "Description": "Success/error toasts appear appropriately",
        "Test Steps": "1. Perform actions that trigger toasts\n2. Observe toast messages",
        "Expected Result": "Toasts appear at top, can be dismissed",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "UI/UX",
        "Feature Name": "Loading Skeletons",
        "Description": "Skeleton loaders during data fetch",
        "Test Steps": "1. Open modals with slow network\n2. Observe loading state",
        "Expected Result": "Skeleton placeholders shown, then content",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "UI/UX",
        "Feature Name": "Responsive Mobile Layout",
        "Description": "App works on mobile devices",
        "Test Steps": "1. Use app on mobile or narrow viewport",
        "Expected Result": "Layout adapts, all features accessible",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "UI/UX",
        "Feature Name": "Responsive Widescreen Layout",
        "Description": "App uses sidebar on wide screens",
        "Test Steps": "1. Use app on viewport >1280px",
        "Expected Result": "Sidebar layout with memory network",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "UI/UX",
        "Feature Name": "PWA Safe Area Handling",
        "Description": "Content respects device safe areas",
        "Test Steps": "1. Use as PWA on device with notch/home indicator",
        "Expected Result": "Content doesn't overlap safe areas",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "UI/UX",
        "Feature Name": "Keyboard Handling (iOS)",
        "Description": "Layout adjusts when keyboard opens",
        "Test Steps": "1. Use on iOS\n2. Focus text input",
        "Expected Result": "Layout adjusts, input stays visible",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "UI/UX",
        "Feature Name": "Haptic Feedback",
        "Description": "Vibration feedback on mobile actions",
        "Test Steps": "1. Use on mobile device\n2. Tap buttons, send messages",
        "Expected Result": "Light haptic feedback on interactions",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "UI/UX",
        "Feature Name": "Confirmation Dialogs",
        "Description": "Confirm destructive actions",
        "Test Steps": "1. Try to delete message or account",
        "Expected Result": "Confirmation dialog appears",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 13. Markdown Rendering
    # ==========================================
    {
        "Feature Category": "Markdown",
        "Feature Name": "Code Block Rendering",
        "Description": "Code blocks display with syntax highlighting",
        "Test Steps": "1. Receive response with code block",
        "Expected Result": "Code displayed in styled block with language tag",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Markdown",
        "Feature Name": "Code Block Copy Button",
        "Description": "Copy code from code block",
        "Test Steps": "1. Hover/tap code block\n2. Click copy button",
        "Expected Result": "Code copied to clipboard, checkmark shown",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Markdown",
        "Feature Name": "Inline Code Copy",
        "Description": "Copy inline code snippets",
        "Test Steps": "1. Click copy button on inline code",
        "Expected Result": "Code copied to clipboard",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Markdown",
        "Feature Name": "External Links",
        "Description": "Links open in new tab",
        "Test Steps": "1. Click external link in response",
        "Expected Result": "Link opens in new browser tab",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Markdown",
        "Feature Name": "Memory Links",
        "Description": "ditto://memory/ links open memory viewer",
        "Test Steps": "1. Click memory link in response",
        "Expected Result": "Memory node viewer opens for that memory",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Markdown",
        "Feature Name": "Image Display",
        "Description": "Images in markdown render correctly",
        "Test Steps": "1. Receive response with image markdown",
        "Expected Result": "Image displayed, clickable for full view",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Markdown",
        "Feature Name": "Lists and Tables",
        "Description": "Lists and tables render correctly",
        "Test Steps": "1. Receive response with lists/tables",
        "Expected Result": "Properly formatted lists and tables",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "Markdown",
        "Feature Name": "Bold and Italic Text",
        "Description": "Text formatting renders correctly",
        "Test Steps": "1. Receive response with **bold** and *italic*",
        "Expected Result": "Text styled appropriately",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },

    # ==========================================
    # 14. Tool Calls and AI Capabilities
    # ==========================================
    {
        "Feature Category": "AI Capabilities",
        "Feature Name": "Web Search Results",
        "Description": "Ditto can search the web",
        "Test Steps": "1. Ask Ditto to search for current info",
        "Expected Result": "Search results displayed with sources",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "AI Capabilities",
        "Feature Name": "Image Generation",
        "Description": "Ditto can generate images",
        "Test Steps": "1. Ask Ditto to create/generate an image",
        "Expected Result": "Image generated and displayed",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "AI Capabilities",
        "Feature Name": "Image Generation Progress",
        "Description": "Show progress during image generation",
        "Test Steps": "1. Request image generation\n2. Observe progress",
        "Expected Result": "Progressive image preview shown",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "AI Capabilities",
        "Feature Name": "Tool Call Progress",
        "Description": "Show tool call status during execution",
        "Test Steps": "1. Trigger action requiring tools\n2. Observe indicators",
        "Expected Result": "Tool call progress/status shown",
        "Priority": "Medium",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "AI Capabilities",
        "Feature Name": "Reasoning Content Display",
        "Description": "Show AI reasoning when available",
        "Test Steps": "1. Use model with reasoning tokens\n2. Observe response",
        "Expected Result": "Reasoning content displayed (if applicable)",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "AI Capabilities",
        "Feature Name": "Seed Memories Display",
        "Description": "Show memories used for response",
        "Test Steps": "1. Send message that uses memories\n2. Observe response",
        "Expected Result": "Related memories may be shown",
        "Priority": "Low",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "AI Capabilities",
        "Feature Name": "Image Understanding",
        "Description": "Ditto can understand attached images",
        "Test Steps": "1. Attach image\n2. Ask about its content",
        "Expected Result": "Ditto describes/analyzes the image",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "AI Capabilities",
        "Feature Name": "PDF Understanding",
        "Description": "Ditto can read PDF content",
        "Test Steps": "1. Attach PDF\n2. Ask about its content",
        "Expected Result": "Ditto summarizes/answers about PDF",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
    {
        "Feature Category": "AI Capabilities",
        "Feature Name": "Audio Transcription",
        "Description": "Ditto can transcribe audio files",
        "Test Steps": "1. Attach audio file\n2. Send to Ditto",
        "Expected Result": "Ditto transcribes/responds to audio content",
        "Priority": "High",
        "Pass/Fail": "",
        "Notes": ""
    },
]


def create_qa_template():
    """Create the QA testing template Excel file."""
    
    # Create DataFrame from features
    df = pd.DataFrame(QA_FEATURES)
    
    # Ensure column order
    columns = [
        "Feature Category",
        "Feature Name", 
        "Description",
        "Test Steps",
        "Expected Result",
        "Priority",
        "Pass/Fail",
        "Notes"
    ]
    df = df[columns]
    
    # Create output path
    output_dir = Path(__file__).parent.parent / "docs"
    output_dir.mkdir(exist_ok=True)
    output_path = output_dir / "qa_feature_template.xlsx"
    
    # Create Excel writer with openpyxl engine
    with pd.ExcelWriter(output_path, engine="openpyxl") as writer:
        df.to_excel(writer, sheet_name="QA Features", index=False)
        
        # Get workbook and worksheet for formatting
        workbook = writer.book
        worksheet = writer.sheets["QA Features"]
        
        # Import openpyxl styles
        from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
        from openpyxl.utils import get_column_letter
        
        # Define styles
        header_font = Font(bold=True, color="FFFFFF", size=11)
        header_fill = PatternFill(start_color="4472C4", end_color="4472C4", fill_type="solid")
        header_alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        
        cell_alignment = Alignment(vertical="top", wrap_text=True)
        thin_border = Border(
            left=Side(style="thin"),
            right=Side(style="thin"),
            top=Side(style="thin"),
            bottom=Side(style="thin")
        )
        
        # Priority colors
        priority_fills = {
            "Critical": PatternFill(start_color="FF6B6B", end_color="FF6B6B", fill_type="solid"),
            "High": PatternFill(start_color="FFB347", end_color="FFB347", fill_type="solid"),
            "Medium": PatternFill(start_color="FFEB3B", end_color="FFEB3B", fill_type="solid"),
            "Low": PatternFill(start_color="90EE90", end_color="90EE90", fill_type="solid"),
        }
        
        # Column widths
        column_widths = {
            "A": 22,  # Feature Category
            "B": 30,  # Feature Name
            "C": 40,  # Description
            "D": 50,  # Test Steps
            "E": 45,  # Expected Result
            "F": 12,  # Priority
            "G": 12,  # Pass/Fail
            "H": 30,  # Notes
        }
        
        # Apply column widths
        for col, width in column_widths.items():
            worksheet.column_dimensions[col].width = width
        
        # Format header row
        for cell in worksheet[1]:
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = header_alignment
            cell.border = thin_border
        
        # Format data rows
        for row_idx, row in enumerate(worksheet.iter_rows(min_row=2, max_row=worksheet.max_row), start=2):
            for col_idx, cell in enumerate(row, start=1):
                cell.alignment = cell_alignment
                cell.border = thin_border
                
                # Apply priority coloring
                if col_idx == 6:  # Priority column
                    priority_value = cell.value
                    if priority_value in priority_fills:
                        cell.fill = priority_fills[priority_value]
                        cell.alignment = Alignment(horizontal="center", vertical="top")
                
                # Center Pass/Fail column
                if col_idx == 7:  # Pass/Fail column
                    cell.alignment = Alignment(horizontal="center", vertical="top")
        
        # Set row height for header
        worksheet.row_dimensions[1].height = 30
        
        # Freeze header row
        worksheet.freeze_panes = "A2"
        
        # Add auto-filter
        worksheet.auto_filter.ref = worksheet.dimensions
    
    print(f"✅ QA template generated successfully!")
    print(f"📄 Output: {output_path}")
    print(f"📊 Total features: {len(QA_FEATURES)}")
    
    # Print summary by category
    category_counts = df["Feature Category"].value_counts().sort_index()
    print("\n📋 Features by Category:")
    for category, count in category_counts.items():
        print(f"   • {category}: {count}")
    
    return output_path


if __name__ == "__main__":
    create_qa_template()

