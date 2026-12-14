# Order processing

This imported service contains the Step Functions workflow for processing
coffee orders. The workflow generates an order number and waits for order
completion.

- `statemachine/` contains the workflow definition.
- `functions/` contains supporting Lambda functions.
- `events/` contains example events.

![Order processing workflow](./repo-resources/stepfunctions_graph.png)

To check the order-number workflow contract locally with Node.js 22 or later:

```sh
node --test backends/3-order-processing/test/order-number.test.js
```

Run this command from the repository root. The tests inspect the workflow
definition; they do not execute it against AWS.

This is an unvalidated baseline, not a deployment guide. See the
[repository README](../../README.md) for the current status.
