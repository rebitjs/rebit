module.exports = class {
  onRunComplete(_, results) {
    const passed = results.testResults
      .flatMap(file => file.testResults)
      .filter(test => test.status === 'passed')
    const asserted = passed.filter(test => test.numPassingAsserts > 0).length
    console.log(
      `Upstream ${process.env.REBIT_DEV ? 'development' : 'production'} cases: ${asserted} passes with Jest assertions, ${passed.length - asserted} without (includes dev-only diagnostics).`
    )
  }
}
