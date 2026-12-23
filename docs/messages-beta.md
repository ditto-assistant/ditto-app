# Text Ditto from a dedicated test Mac

This is a one-person transport experiment. It does not enroll customers, provision a number, or link a Ditto account by phone. The test Mac runs a standalone process. The tester's Mac can be offline. No Apple Business account is involved.

Use a dedicated Mac and Apple account, a consenting tester, and a separate test-only Ditto CLI login with an isolated agent and thread. Confirm the agent has no sensitive memory or connected tools. The sender can exercise that agent's permissions. Never use a personal or shared login. Use synthetic content only. The CLI and Messages receive text through process arguments, and Messages and Ditto can retain conversation history. Agent turns can incur normal usage charges.

1. With approval for the live test, start a direct iMessage chat from the tester's phone or Apple Account email to the dedicated Mac. Grant the terminal Full Disk Access and allow Messages automation when prompted. This process runs independently of Ditto Desktop and its switches.
2. Use the repository Node version and installed dependencies. Set DITTO_TEST_HANDLE to the exact sender address in Messages (international phone number or email). Set DITTO_TEST_AGENT and DITTO_TEST_THREAD to the isolated agent and thread IDs. Verify the CLI account and thread before starting.
3. Run `node scripts/desktop/messages-beta.cjs --dedicated-test-mac` in a private terminal. Have the tester send the displayed code in that chat within five minutes. Wait for the linking reply.
4. Send `/ditto What is 2 + 2?`. Expect one answer in the same conversation. An unprefixed message should receive no answer. Send STOP to disconnect. A running agent turn may finish. Stop the process with Control-C for immediate local shutdown.

The session ends after ten requests or 30 minutes from startup. It ignores history, groups, SMS and outgoing messages. Errors stop the process without retrying an uncertain send. Run only one instance. Revoke temporary macOS permissions after testing. Production would require account-bound enrollment, durable delivery handling and provider approval.
