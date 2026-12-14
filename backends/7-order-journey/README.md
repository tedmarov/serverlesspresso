# Order journey

This imported service contains a Step Functions workflow and a Lambda function
for generating an HTML view of an order's journey.

- `statemachine/` contains the workflow definition and example events.
- `functions/GenerateHtml/` contains the HTML generator and example inputs.
- `template.yaml` defines AWS resources for the service.

This is an unvalidated baseline, not a deployment guide. See the
[repository README](../../README.md) for the current status.
