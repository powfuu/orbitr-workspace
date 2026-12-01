import assert from "node:assert";
import { test } from "node:test";
import { branchParam, cleanUrl, colorState, flattenJobs, jobPath, jobsFor, paramsQuery, parseBuild, parseParams, parseStages, queueId, queueState, validUrl } from "./jenkinsParse.ts";

test("cleans pasted Jenkins URLs", () => {
  assert.equal(cleanUrl(" jenkins.acme.com/job/app/ "), "https://jenkins.acme.com");
  assert.equal(cleanUrl("http://10.0.0.5:8080/jenkins/view/all/"), "http://10.0.0.5:8080/jenkins");
  assert.equal(cleanUrl("https://ci.acme.com/?x=1"), "https://ci.acme.com");
  assert.ok(validUrl("https://ci.acme.com"));
  assert.ok(!validUrl("https://u:p@ci.acme.com"));
});

test("job paths encode each name once", () => {
  assert.equal(jobPath(["apps", "web", "feature%2Fx"]), "job/apps/job/web/job/feature%252Fx");
});

test("flattens folders, keeps multibranch, maps colours", () => {
  const jobs = flattenJobs([
    { name: "apps", _class: "com.cloudbees.hudson.plugins.folder.Folder", jobs: [{ name: "web", _class: "org.jenkinsci.plugins.workflow.multibranch.WorkflowMultiBranchProject" }, { name: "deploy-web", _class: "org.jenkinsci.plugins.workflow.job.WorkflowJob", color: "blue_anime" }] },
    { name: "old", _class: "hudson.model.FreeStyleProject", color: "red" },
  ]);
  assert.deepEqual(jobs.map((j) => [j.fullName, j.kind, j.state]), [["apps/web", "multibranch", "none"], ["apps/deploy-web", "pipeline", "running"], ["old", "job", "failed"]]);
  assert.equal(colorState("yellow"), "unstable");
  assert.deepEqual(jobsFor(jobs, "Web").map((j) => j.fullName), ["apps/web", "apps/deploy-web"]);
});

test("parameters with defaults and the branch one", () => {
  const ps = parseParams([{}, { parameterDefinitions: [
    { name: "ENV", type: "ChoiceParameterDefinition", choices: ["qa", "pre", "pro"] },
    { name: "GIT_BRANCH", type: "StringParameterDefinition", defaultParameterValue: { value: "develop" } },
    { name: "DRY", type: "BooleanParameterDefinition", defaultParameterValue: { value: false } },
  ] }]);
  assert.deepEqual(ps.map((p) => [p.name, p.type, p.value]), [["ENV", "choice", "qa"], ["GIT_BRANCH", "string", "develop"], ["DRY", "boolean", "false"]]);
  assert.equal(branchParam(ps)?.name, "GIT_BRANCH");
  assert.equal(paramsQuery({ GIT_BRANCH: "feature/a b", ENV: "qa" }), "GIT_BRANCH=feature%2Fa%20b&ENV=qa");
});

test("builds, stages and queue", () => {
  const b = parseBuild({ number: 7, result: null, building: true, timestamp: 5, actions: [null, { causes: [{ userName: "Ana" }] }, { parameters: [{ name: "ENV", value: "qa" }] }] });
  assert.deepEqual([b.state, b.by, b.params.ENV], ["running", "Ana", "qa"]);
  assert.equal(parseBuild({ number: 6, result: "FAILURE" }).state, "failed");
  assert.deepEqual(parseStages({ stages: [{ name: "Build", status: "SUCCESS", durationMillis: 3 }, { name: "Deploy", status: "IN_PROGRESS" }] }).map((s) => s.state), ["success", "running"]);
  assert.equal(queueId("https://ci/queue/item/42/"), 42);
  assert.equal(queueId(null), null);
  assert.deepEqual(queueState({ executable: { number: 9 } }), { number: 9, cancelled: false, why: "" });
});
