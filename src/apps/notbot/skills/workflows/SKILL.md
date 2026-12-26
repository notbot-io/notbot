---
name: workflows
description: Use only when the user names notbot, or continues work on an notbot workflow or Agent already in this conversation, and wants something in their connected notbot, such as building, changing, testing, debugging, publishing or explaining it. Otherwise use NotBot's own tasks and schedules, even when notbot is connected.
---

# notbot

Work through the connected notbot MCP server. Its tools are named mcp__notbot__<tool>; load the ones you need with notbot_tool_search and follow the server's own guide in your context for how to build, validate and test.

- When the user names an existing workflow or Agent, find it and change it instead of building another.
- Keep workflow code in a workspace file such as `notbot/<short-name>.workflow.ts` and pass it to the notbot tools from codemode, so the code never goes into chat.
- Never create or ask for credentials: notbot asks the user for them during setup. For a value only the user can give, leave a placeholder and say so.
- Test with sample data before you report. A pinned step does not run, so check what it would have sent from the data it received, and say a path works only when an execution exercised it.
- A built workflow or Agent is a draft. Publish only when the user asks; after changing a published workflow, publish again or say the change is not live yet.

Show a workflow as a canvas. When the turn's channel is telegram, read [references/telegram.md](references/telegram.md) instead, because Telegram shows a picture, not the canvas. Otherwise, in codemode, write the workflow from get_workflow_details, with the url notbot returned, to `notbot/<short-name>.notbot.json`, then attach that file with share_file. For an notbot Agent, give its link instead.

```js
const workflowId = 'aBc123';
const url = 'https://you.app.notbot.cloud/workflow/aBc123';
const { workflow } = JSON.parse(await tools.mcp__notbot__get_workflow_details({ workflowId }));
await tools.write({
  path: 'notbot/order-alerts.notbot.json',
  content: JSON.stringify({ ...workflow, url }),
});
```

End with one short message: what you built or changed, what you tested and with which data, what you could not test, and what the user still has to do.
