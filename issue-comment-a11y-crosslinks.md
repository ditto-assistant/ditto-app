Added to the Ditto Assistant project board:
https://github.com/orgs/ditto-assistant/projects/3/views/1

Cross-repo dependency links for this work:

- Backend API dependency (pair titles in conversations payload): https://github.com/ditto-assistant/backend/issues/661
- Agentic pipeline dependency (generate/store pair titles): https://github.com/ditto-assistant/agentic-pipelines/issues/32

Proposed sequence:
1. agentic-pipelines emits stable pair titles
2. backend includes titles in conversations endpoint
3. ditto-app wires titles into `aria-labelledby` and contextual action labels
