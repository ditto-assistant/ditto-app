export type TestReport = {
  numFailedTests: number
  numPassedTests: number
  numRuntimeErrorTestSuites?: number
  testResults: Array<{
    assertionResults: Array<{ fullName: string; status: string }>
  }>
}

// A syntax/import error or a timeout is not evidence that a regression works.
export function detectedMutation(report: TestReport, testName: string) {
  return (
    (report.numRuntimeErrorTestSuites ?? 0) === 0 &&
    report.numFailedTests > 0 &&
    report.testResults.some((suite) =>
      suite.assertionResults.some(
        (test) => test.status === "failed" && test.fullName.includes(testName)
      )
    )
  )
}

export function replaceExactlyOnce(
  source: string,
  before: string,
  after: string
) {
  if (!before || source.split(before).length !== 2) {
    throw new Error(
      "Mutation anchor must occur exactly once; update the contract after refactoring."
    )
  }
  return source.replace(before, after)
}
