# Hosted device feasibility

Decision proposal for Sovereign accounts. No deployment, pricing or credential transfer is authorized by this design.

## Execution boundary

| Work                                      | Without an online personal device       | Possible opt-in hosted device                            |
| ----------------------------------------- | --------------------------------------- | -------------------------------------------------------- |
| Public search with no personal references | Ordinary cloud worker                   | Unnecessary                                              |
| Personal recall                           | Wait for a trusted device               | Measured search service with a separately approved index |
| Discord or messages                       | Wait for the linked device              | Only where the provider permits a separate hosted login  |
| Arbitrary workflow or script              | Hold until dependencies can be verified | Require a supported executor for every private step      |

An online browser can be a trusted device while open. A suspended tab cannot guarantee scheduled work. Today the local search covers literal matches in personal facts only. Treat a completion receipt as terminal for that action. Never continue a model turn with guessed output. Any future private multi-step flow needs local orchestration, a device-bound claim before effects, cancellation, idempotency and reconciliation after a lost acknowledgement.

## Two different prototypes

1. Test recall against synthetic data in a [Nitro Enclave](https://docs.aws.amazon.com/enclaves/latest/user/nitro-enclave.html). It has no persistent storage or external network. An untrusted parent can relay encrypted storage and traffic over vsock. Terminate authenticated channels inside the enclave. Verify fresh attestation and the embedded recipient key on an already trusted device before granting a limited index capability. [KMS attestation](https://docs.aws.amazon.com/enclaves/latest/user/kms.html) can protect service material. Ditto-controlled KMS policy alone cannot establish user custody.
2. Test a persistent single-user guest on [EC2 with SEV-SNP](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/sev-snp.html) or Cathedral. Verify the measured boot chain, application image, configuration and update policy independently of the host. Require an explicit device enrollment and a separate provider authorization inside the guest. Never forward the vault password, recovery kit, root key or desktop cookies. A provider that requires a local phone or forbids hosted sessions stays device-only. A dedicated [Elastic IP](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/elastic-ip-addresses-eip.html) can stabilize AWS egress. The provider sees a new network relative to home. A home relay depends on a home device remaining online.

## Go/no-go before offering an add-on

Use only synthetic accounts. Test unexpected measurements, debug builds, stale attestations, cloned disks, revoked devices and rollback across restarts. Require independent verification of updates, encrypted persistent storage, rollback protection, no operator shell or plaintext telemetry, and bounded offline leases with reauthorization. Document who can change image policy and how a browser-only customer independently verifies the client. The operator can still interrupt service and observe timing. Revocation cannot erase previously seen data. Test provider logout and token revocation separately.

Measure idle and active compute, encrypted disk, static IPv4, bandwidth and restore time per tenant. Require explicit consent to cost, availability, provider visibility and new login alerts. Do not promise an operator-inaccessible desktop until the full path has been independently verified.
