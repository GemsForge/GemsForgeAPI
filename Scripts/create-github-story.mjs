import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const usage = `Usage: node Scripts/create-github-story.mjs --title "type(scope): description" [options]

The title omits the story number: GitHub assigns it on creation, and the helper
then renames the issue to "type(scope): GLIFE-number description".

Options:
  --body TEXT              Markdown issue body
  --labels a,b             Additional labels to apply (type and scope are inferred)
  --assignees a,b          GitHub usernames to assign
  --milestone NUMBER       Milestone number
  --project NAME            Project name or number (metadata workflow target)
  --parent-issue NUMBER    Native parent/sub-issue relationship
  --blocked-by a,b         Native prerequisite issue numbers
  --blocking a,b           Native dependent issue numbers
  --repo OWNER/REPOSITORY  Repository (defaults to GITHUB_REPOSITORY)
`;

const valueAfter = (args, index, option) => {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${option} requires a value.`);
  return value;
};

const parseList = (value, option) => {
  if (!value) return [];
  const values = value.split(",").map((item) => item.trim()).filter(Boolean);
  if (values.some((item) => option.endsWith("issue") || option.includes("blocked") || option.includes("blocking")
    ? !/^[1-9]\d*$/.test(item)
    : item.length === 0)) {
    throw new Error(`${option} contains an invalid value.`);
  }
  return [...new Set(values)];
};

const typeLabels = new Map([
  ["feat", "feature"],
  ["fix", "fix"],
  ["refactor", "refactor"],
  ["test", "testing"],
  ["docs", "documentation"],
  ["chore", "chore"],
]);

const engineeringScopes = new Set(["api", "ui", "database", "infrastructure", "model", "schema", "security", "service"]);
const choreScopes = new Set(["ci", "infrastructure", "testing"]);

export function inferLabels(title, explicitLabels = []) {
  const match = /^(feat|fix|refactor|test|docs|chore)\(([a-z0-9-]+)\):\s+/.exec(title);
  if (!match) throw new Error("Title must use type(scope): short imperative description.");
  const [, type, scope] = match;
  if (!typeLabels.has(type)) {
    throw new Error(`No active label is configured for story type '${type}'.`);
  }
  const scopeIsValid = type === "docs"
    ? /^[a-z0-9-]+$/.test(scope)
    : type === "chore" ? choreScopes.has(scope) : engineeringScopes.has(scope);
  if (!scopeIsValid) {
    throw new Error(`Unknown story scope '${scope}'. Use an existing scope label.`);
  }
  return [...new Set([typeLabels.get(type), scope, ...explicitLabels])];
}

const parseArgs = (args) => {
  const options = { labels: [], assignees: [], blockedBy: [], blocking: [] };
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    if (option === "--help") return { help: true };
    const valueOptions = new Set(["--title", "--body", "--labels", "--assignees", "--milestone",
      "--parent-issue", "--blocked-by", "--blocking", "--repo", "--project"]);
    if (!valueOptions.has(option)) throw new Error(`Unknown option: ${option}`);
    const value = valueAfter(args, index, option);
    index += 1;
    if (option === "--title") options.title = value;
    else if (option === "--body") options.body = value;
    else if (option === "--labels") options.labels = parseList(value, option);
    else if (option === "--assignees") options.assignees = parseList(value, option);
    else if (option === "--milestone" || option === "--parent-issue") {
      if (!/^[1-9]\d*$/.test(value)) throw new Error(`${option} must be a positive number.`);
      options[option === "--milestone" ? "milestone" : "parentIssue"] = value;
    } else if (option === "--blocked-by") options.blockedBy = parseList(value, option);
    else if (option === "--blocking") options.blocking = parseList(value, option);
    else if (option === "--project") options.project = value;
    else options.repo = value;
  }
  if (!options.title) throw new Error("--title is required.");
  options.repo ||= process.env.GITHUB_REPOSITORY;
  if (!options.repo || !/^[^/]+\/[^/]+$/.test(options.repo)) {
    throw new Error("Set GITHUB_REPOSITORY or supply --repo OWNER/REPOSITORY.");
  }
  return options;
};

const runGh = (args, { json = true } = {}) => {
  const output = execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return json ? JSON.parse(output) : output.trim();
};

const storyNumberPrefix = /^([^:]+):\s+(?:(?:#|[A-Z]{4,5}-)[1-9]\d*\s+)?/;

// This repository's project key, shared with the commit policy (#718).
const projectKey = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "commit-policy.json"), "utf8")).key;

// The issue number does not exist until GitHub creates the issue, so titles
// are written without it. Any number supplied anyway is replaced with the real
// one, prefixed with the project key: "feat(api): GLIFE-42 add pages".
export function numberedStoryTitle(title, issueNumber, key = projectKey) {
  return title.replace(storyNumberPrefix, `$1: ${key}-${issueNumber} `);
}

export function createStory(options, run = runGh) {
  const labels = inferLabels(options.title, options.labels);
  const draftTitle = options.title.replace(storyNumberPrefix, "$1: ");
  const issueArgs = ["api", `repos/${options.repo}/issues`, "--method", "POST", "-f", `title=${draftTitle}`];
  if (options.body) issueArgs.push("-f", `body=${options.body}`);
  for (const label of labels) issueArgs.push("-f", `labels[]=${label}`);
  for (const assignee of options.assignees) issueArgs.push("-f", `assignees[]=${assignee}`);
  if (options.milestone) issueArgs.push("-f", `milestone=${options.milestone}`);
  const issue = run(issueArgs);
  const numberedTitle = numberedStoryTitle(draftTitle, issue.number);
  run(["api", `repos/${options.repo}/issues/${issue.number}`, "--method", "PATCH", "-f", `title=${numberedTitle}`]);
  const metadataWorkflow = options.metadataWorkflow || process.env.GITHUB_METADATA_WORKFLOW || "sync-issue-metadata.yml";
  const workflowArgs = ["workflow", "run", metadataWorkflow, "--repo", options.repo, "--ref", "master",
    "-f", `issue_number=${issue.number}`];
  if (options.parentIssue) workflowArgs.push("-f", `parent_issue=${options.parentIssue}`);
  if (options.blockedBy.length) workflowArgs.push("-f", `blocked_by=${options.blockedBy.join(",")}`);
  if (options.blocking.length) workflowArgs.push("-f", `blocking=${options.blocking.join(",")}`);
  // `gh workflow run` prints text, not JSON. The issue already exists here, so
  // a dispatch failure is reported alongside the issue instead of discarding it.
  let workflowDispatch = "dispatched";
  try {
    run(workflowArgs, { json: false });
  } catch (error) {
    workflowDispatch = `failed: ${error.message}`;
  }
  return { issueNumber: issue.number, issueURL: issue.html_url, title: numberedTitle, workflow: metadataWorkflow, workflowDispatch };
}

if (process.argv[1]?.endsWith("create-github-story.mjs")) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) console.log(usage);
    else {
      const result = createStory(options);
      console.log(JSON.stringify(result, null, 2));
      if (result.workflowDispatch !== "dispatched") process.exitCode = 1;
    }
  } catch (error) {
    console.error(`${error.message}\n\n${usage}`);
    process.exitCode = 1;
  }
}
