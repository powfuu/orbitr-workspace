import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "../../stores/persist";
import { isTauri } from "../../lib/platform";
import { BUILDS_TREE, JOBS_TREE, cleanUrl, flattenJobs, jobPath, paramsQuery, parseBuild, parseParams, parseStages, queueId, queueState, type JenkinsBuild, type JenkinsJob, type JenkinsParam, type JenkinsStage } from "./jenkinsParse";

/** Jenkins at whatever URL the user types: connection (token in the Keychain), jobs, deploys, live logs. */

interface Persisted {
  url: string;
  user: string;
  me: string | null;
  /** Last job list (for ⌘K quick access before the tab is opened). */
  jobs: JobRef[];
  /** Where the Jenkins tab is: dashboard, a job, or one build of it. Restored when you come back. */
  nav: { job: JobRef | null; build: number | null };
  /** Jobs opened as sidebar tabs (closable). */
  openJobs: JobRef[];
}
export interface JobRef {
  fullName: string;
  segments: string[];
  kind: string;
}
interface JenkinsState extends Persisted {

  /** null until the first check. */
  vpn: boolean | null;
}

export const useJenkins = create<JenkinsState>()(
  persist((): JenkinsState => ({ url: "", user: "", me: null, jobs: [], nav: { job: null, build: null }, openJobs: [], vpn: null }), {
    ...persistOptions,
    name: "orbitr.jenkins",
    partialize: (s): Persisted => ({ url: s.url, user: s.user, me: s.me, jobs: s.jobs, nav: s.nav, openJobs: s.openJobs }),
  }),
);

interface Reply {
  status: number;
  location: string | null;
  more: boolean;
  size: string | null;
  body: string;
}
const send = (method: "GET" | "POST", path: string) => {
  const { url, user } = useJenkins.getState();
  return invoke<Reply>("jenkins_send", { url, user, method, path });
};
const get = async <T,>(path: string) => JSON.parse((await send("GET", path)).body) as T;

export async function connect(rawUrl: string, user: string, token: string) {
  const url = cleanUrl(rawUrl);
  user = user.trim();
  const me = JSON.parse(await invoke<string>("jenkins_connect", { url, user, token: token.trim() })) as { fullName?: string; id?: string };
  useJenkins.setState({ url, user, me: me.fullName || me.id || user });
}

export async function disconnect() {
  const { url, user } = useJenkins.getState();
  await invoke("jenkins_disconnect", { url, user }).catch(() => undefined);
  useJenkins.setState({ me: null, jobs: [], openJobs: [], nav: { job: null, build: null } });
}

export const checkVpn = () => (isTauri ? invoke<boolean>("jenkins_vpn").then((vpn) => useJenkins.setState({ vpn }), () => undefined) : Promise.resolve());

/** VPN state every 5 s (cheap: one ifconfig). Call once at startup. */
export function startVpnWatch() {
  if (!isTauri) return;
  void checkVpn();
  window.setInterval(() => void checkVpn(), 5_000);
}

export type Job = JenkinsJob & { segments: string[] };

export async function listJobs(): Promise<Job[]> {
  const r = await get<{ jobs?: Parameters<typeof flattenJobs>[0] }>(`api/json?tree=${JOBS_TREE}`);
  const jobs = flattenJobs(r.jobs);
  useJenkins.setState({ jobs: jobs.map((j) => ({ fullName: j.fullName, segments: j.segments, kind: j.kind })) });
  return jobs;
}

/** Branches of a multibranch project (each one a pipeline job). */
export async function branchesOf(job: Job): Promise<Job[]> {
  const r = await get<{ jobs?: Parameters<typeof flattenJobs>[0] }>(`${jobPath(job.segments)}/api/json?tree=jobs[name,_class,color]`);
  return flattenJobs(r.jobs, job.segments).map((b) => ({ ...b, name: decodeURIComponent(b.name) }));
}

export interface JobDetail {
  params: JenkinsParam[];
  builds: JenkinsBuild[];
  buildable: boolean;
}
export async function jobDetail(segments: string[]): Promise<JobDetail> {
  const r = await get<{ buildable?: boolean; property?: Parameters<typeof parseParams>[0]; builds?: Parameters<typeof parseBuild>[0][] }>(
    `${jobPath(segments)}/api/json?tree=buildable,property[parameterDefinitions[name,type,description,choices,defaultParameterValue[value]]],${BUILDS_TREE}`,
  );
  return { params: parseParams(r.property), builds: (r.builds ?? []).map(parseBuild), buildable: r.buildable !== false };
}

/** Starts a build; returns the queue item id (follow it with `waitForBuild`). */
export async function startBuild(segments: string[], values: Record<string, string> | null): Promise<number | null> {
  const q = values && Object.keys(values).length ? `buildWithParameters?${paramsQuery(values)}` : "build";
  return queueId((await send("POST", `${jobPath(segments)}/${q}`)).location);
}

/** Polls the queue until the build starts; returns its number (null if cancelled). */
export async function waitForBuild(id: number, onWhy: (why: string) => void, signal: { stop: boolean }): Promise<number | null> {
  while (!signal.stop) {
    const s = queueState(await get(`queue/item/${id}/api/json`));
    if (s.number != null) return s.number;
    if (s.cancelled) return null;
    onWhy(s.why);
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}

export const buildInfo = async (segments: string[], n: number) => parseBuild(await get(`${jobPath(segments)}/${n}/api/json?tree=number,result,building,timestamp,duration,actions[causes[userName,shortDescription],parameters[name,value]]`));

/** Pipeline stages; empty for freestyle jobs. */
export const stages = (segments: string[], n: number): Promise<JenkinsStage[]> => get<Parameters<typeof parseStages>[0]>(`${jobPath(segments)}/${n}/wfapi/describe`).then(parseStages, () => []);

/** Next log chunk from `start`. */
export async function logChunk(segments: string[], n: number, start: number) {
  const r = await send("GET", `${jobPath(segments)}/${n}/logText/progressiveText?start=${start}`);
  return { text: r.body, next: Number(r.size ?? start + r.body.length), more: r.more };
}

export const stopBuild = (segments: string[], n: number) => send("POST", `${jobPath(segments)}/${n}/stop`);

export const buildUrl = (segments: string[], n?: number) => `${useJenkins.getState().url}/${jobPath(segments)}/${n ?? ""}`;

export function openJenkins(job?: string) {
  if (job) {
    const j = useJenkins.getState().jobs.find((x) => x.fullName === job);
    if (j) useJenkins.setState((s) => ({ nav: { job: refOf(j), build: null }, openJobs: s.openJobs.some((x) => x.fullName === j.fullName) ? s.openJobs : [...s.openJobs, refOf(j)] }));
  }
  void import("../../stores/tabStore").then(({ useTabs }) => useTabs.getState().open({ type: "jenkins" }));
}

// ---- Navigation inside the Jenkins tab ----

const refOf = (j: JobRef): JobRef => ({ fullName: j.fullName, segments: j.segments, kind: j.kind });

export const goDashboard = () => useJenkins.setState({ nav: { job: null, build: null } });

/** Opens a job (and adds it to the sidebar tabs). */
export function openJob(j: JobRef, build: number | null = null) {
  const ref = refOf(j);
  useJenkins.setState((s) => ({
    nav: { job: ref, build },
    openJobs: s.openJobs.some((x) => x.fullName === ref.fullName) ? s.openJobs : [...s.openJobs, ref],
  }));
  openJenkins();
}
export const openBuild = (n: number | null) => useJenkins.setState((s) => ({ nav: { ...s.nav, build: n } }));

export function closeJob(fullName: string) {
  useJenkins.setState((s) => ({
    openJobs: s.openJobs.filter((x) => x.fullName !== fullName),
    nav: s.nav.job?.fullName === fullName ? { job: null, build: null } : s.nav,
  }));
}
