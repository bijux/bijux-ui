import { isDeepStrictEqual } from 'node:util';

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Require a populated SPDX document before treating an attestation as SBOM evidence. */
export function assertSpdxDocument(value: unknown): asserts value is Record<string, unknown> {
  if (!record(value) || value.spdxVersion !== 'SPDX-2.3' || value.SPDXID !== 'SPDXRef-DOCUMENT' ||
      typeof value.name !== 'string' || !value.name || typeof value.documentNamespace !== 'string' ||
      !value.documentNamespace || !Array.isArray(value.packages) || value.packages.length === 0) {
    throw new Error('candidate SBOM is not a populated SPDX 2.3 document');
  }
}

/** Check the verified statement belongs to this exact image and workflow attempt. */
export function assertVerifiedAttestation(result: unknown, imageDigest: string, predicateType: string,
                                          runUrl: string, predicate?: unknown): void {
  if (!/^sha256:[a-f0-9]{64}$/.test(imageDigest) ||
      !/^https:\/\/github\.com\/bijux\/bijux-ui\/actions\/runs\/[0-9]+\/attempts\/[0-9]+$/.test(runUrl) ||
      !Array.isArray(result)) throw new Error('invalid attestation evidence identity');
  const matched = result.some((item: unknown) => {
    if (!record(item) || !record(item.verificationResult)) return false;
    const verification = item.verificationResult;
    if (!record(verification.statement) || !record(verification.signature) ||
        !record(verification.signature.certificate)) return false;
    const statement = verification.statement;
    if (verification.signature.certificate.runInvocationURI !== runUrl ||
        statement.predicateType !== predicateType || !Array.isArray(statement.subject)) return false;
    const subject = statement.subject.some((entry: unknown) => record(entry) &&
      entry.name === 'ghcr.io/bijux/bijux-ui' && record(entry.digest) &&
      entry.digest.sha256 === imageDigest.slice('sha256:'.length));
    return subject && (predicate === undefined || isDeepStrictEqual(statement.predicate, predicate));
  });
  if (!matched) throw new Error('no verified attestation matches the image, run and evidence');
}
