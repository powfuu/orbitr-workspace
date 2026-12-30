import type { TabTarget } from "../../types";
import { HomeView } from "../../components/workspace/HomeView";
import { ProjectView } from "../../components/workspace/ProjectView";
import { WorkspaceView } from "../../components/workspace/WorkspaceView";
import { AgentView } from "../../components/agents/AgentView";
import { SettingsView } from "../../components/settings/SettingsView";
import { GitView } from "../../components/git/GitView";
import { IntegrationsView, NewsView } from "../../components/workspace/SectionPage";
import { JiraView } from "../../components/jira/JiraView";
import { JenkinsView } from "../../components/jenkins/JenkinsView";
import { WebView } from "../../components/web/WebView";
import { BitbucketView } from "../../components/bitbucket/BitbucketView";

export function renderTarget(t: TabTarget) {
  switch (t.type) {
    case "home": return <HomeView />;
    case "workspace": return <WorkspaceView id={t.id} />;
    case "project": return <ProjectView id={t.id} />;
    case "agent": return <AgentView id={t.id} />;
    case "settings": return <SettingsView />;
    case "integrations": return <IntegrationsView />;
    case "news": return <NewsView />;
    case "jira": return <JiraView />;
    case "jenkins": return <JenkinsView />;
    case "bitbucket": return <BitbucketView />;
    case "git": return <GitView id={t.id} />;
    case "web": return <WebView id={t.id} />;
  }
}
