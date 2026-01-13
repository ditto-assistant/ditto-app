---
allowed-tools: Bash(git config user.name), Bash(git status:*)
description: Generate HeyDitto Technical Report
---

You are tasked with creating a comprehensive report from the current chat conversation about work on HeyDitto (frontend, backend, API, services, database, infrastructure).

## Instructions

1. **Immediately Generate Report**
   - Analyze the conversation and create a report right away
   - Use a descriptive auto-generated name based on the main topics discussed
   - Format the filename as: `YYYY-MM-DD-[auto-generated-topic-name].md`

2. **Generate Report Structure**

   Create a detailed markdown report with the following structure:

   ```markdown
   # [Report Title]

   **Author**: !`git config user.name`\
   **Date**: [Current Date]\
   **Topics Covered**: [List main topics]

   ---

   ## Table of Contents

   - [Overview](#overview)
   - [Key Accomplishments](#key-accomplishments)
   - [Technical Changes](#technical-changes)
   - [Code References](#code-references)
   - [Challenges & Solutions](#challenges--solutions)
   - [Decisions Made](#decisions-made)
   - [Testing & Iteration](#testing--iteration)
   - [Dependencies & Breaking Changes](#dependencies--breaking-changes) _(skip if not applicable)_
   - [Security & Decentralization](#security--decentralization) _(skip if not applicable)_
   - [Deployment Considerations](#deployment-considerations) _(skip if not applicable)_
   - [Next Steps](#next-steps)

   ---

   ## Executive Summary

   [Brief summary of what was accomplished in this conversation]

   [back to top](#table-of-contents)

   ---

   ## Key Accomplishments

   [Bullet list of main achievements]

   [back to top](#table-of-contents)

   ---

   ## Technical Changes

   ### [Category 1]

   [Details of changes]

   ### [Category 2]

   [Details of changes]

   [back to top](#table-of-contents)

   ---

   ## Code References

   [List all files that were modified or created with markdown links]

   Example format:

   - Frontend: [`ditto-app/src/components/Chat.tsx`](../../ditto-app/src/components/Chat.tsx) - Updated chat UI component
   - Backend: [`pkg/api/v2/chatv2.go`](../../pkg/api/v2/chatv2.go) - Updated chat API endpoint
   - Services: [`pkg/services/firestoremem/deepsearch/client.go`](../../pkg/services/firestoremem/deepsearch/client.go) - Enhanced memory search
   - Database: [`cmd/dbmgr/migrations/v0.X.Y/01_add_column.sql`](../../cmd/dbmgr/migrations/) - Added database migration

   [back to top](#table-of-contents)

   ---

   ## Challenges & Solutions

   ### Challenge 1: [Title]

   **Problem**: [Description]
   **Solution**: [How it was resolved]

   [back to top](#table-of-contents)

   ---

   ## Decisions Made

   [List of key decisions and rationale]

   [back to top](#table-of-contents)

   ---

   ## Testing & Iteration

   ### Tests Performed

   - [Description of test type and scope]
   - [Result/outcome of test]

   Example format:

   - **Frontend Tests**: Verified UI component behavior with different states
     - Result: 15 test cases passing ✅
   - **Backend Tests**: Added tests for API endpoint with valid/invalid requests
     - Result: All 12 test cases passing ✅
   - **Integration Tests**: Tested full flow from frontend through backend to services/database
     - Result: Performance optimization identified; resolved in iteration 2

   ### Iteration Cycles

   | Iteration | Focus                  | Changes             | Result    |
   | --------- | ---------------------- | ------------------- | --------- |
   | 1         | Initial implementation | [Brief description] | [Outcome] |
   | 2         | Bug fixes/refinements  | [Brief description] | [Outcome] |

   ### Testing Coverage

   - Files tested: [List test files or areas]
   - Coverage metrics: [If applicable, e.g., line coverage %, test count]
   - Gaps identified: [Any areas that need more testing]

   [back to top](#table-of-contents)

   ---

   ## Dependencies & Breaking Changes

   _(Skip this section if no dependencies were added/removed or if there are no breaking changes)_

   ### Dependencies Added

   - [Dependency name] - [Version] - [Reason for addition]

   ### Dependencies Removed

   - [Dependency name] - [Reason for removal]

   ### Breaking Changes

   - [Description of breaking change]
   - [Migration path or impact on consumers]

   [back to top](#table-of-contents)

   ---

   ## Security & Decentralization

   _(Skip this section if there are no security implications or decentralization considerations)_

   ### Security Implications

   - [Security consideration or audit point]
   - [Potential risk and mitigation]

   ### Decentralization Posture

   - [How changes affect decentralization]
   - [Alignment with security & decentralization principles]

   [back to top](#table-of-contents)

   ---

   ## Deployment Considerations

   _(Skip this section if no deployment considerations apply)_

   ### Deployment Steps

   - [Step 1]
   - [Step 2]

   ### Rollback Plan

   [Description of how to rollback if needed]

   ### Testing in Production

   [Any monitoring or gradual rollout strategy]

   [back to top](#table-of-contents)

   ---

   ## Next Steps

   [Suggested next actions or improvements]

   [back to top](#table-of-contents)
   ```

3. **Save the Report**
   - Save the report to `docs/reports/YYYY-MM-DD-[report-name].md`
   - Use the current date in YYYY-MM-DD format
   - Use the report name provided by the user (converted to kebab-case)

4. **Report Content Guidelines**
   - Be comprehensive but concise
   - Use bullet points for easy scanning
   - Include specific examples and code snippets where relevant
   - When referencing files, use markdown links: `[filename](path/to/file.md)`
   - Highlight important insights or lessons learned
   - Include metrics if applicable (number of files changed, features added, bugs fixed, etc.)
   - **Purpose for sharing**: Reports are checked into the repository and shared with team members for context
   - **Purpose for future reference**: Reports are searchable and can be referenced when similar problems arise
   - **Searchable content**: Include enough detail that the report can be discovered via keyword search
   - **Security & decentralization focus**: Emphasize security implications, decentralization considerations, and alignment with project principles

5. **Ask Follow-Up Questions AFTER Generating Report**
   - After the report is generated and saved, ask 5-7 thoughtful follow-up questions
   - These questions should NOT be included in the report itself
   - Questions should help capture missing information
   - Ask about user satisfaction and outcomes
   - Inquire about areas needing more detail
   - Ask about priorities for future work
   - Keep questions open-ended to encourage detailed responses

6. **Use User Answers to Improve Report**
   - After receiving the follow-up questions, review the report and identify any gaps
   - If a question revealed missing information, add it to the report
   - If a question revealed a new insight, incorporate it into the report
   - If a question revealed a need for clarification, update the report
   - If a question revealed a potential improvement, note it for future work

## Example Usage

When user invokes this command about HeyDitto work:

1. Immediately analyze the conversation
2. Auto-generate an appropriate report name based on topics discussed (e.g., "2025-10-20-chat-ui-refactor", "2025-10-20-api-v2-encryption")
3. Generate and save the comprehensive report to `docs/reports/YYYY-MM-DD-[report-name].md`
4. Present the generated report to the user
5. Ask 5-7 thoughtful follow-up questions to gather additional context and insights

Examples of HeyDitto topics:

- **Frontend**: UI components, state management, performance, styling, form handling
- **Backend API**: Endpoint implementation or changes (v1, v2, v3), request/response handling
- **Database**: Migrations, schema updates, SQLite/Firestore operations
- **Services**: LLM integration, model updates, external APIs, search functionality
- **Infrastructure**: Stripe integration, authentication, encryption, deployment
- **Performance**: Optimization, caching, load testing
- **Bug fixes**: Debugging, issue resolution, edge case handling
