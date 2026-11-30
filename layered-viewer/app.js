import { mountLayeredViewer } from "./viewer.js?v=00b7aedab834";

const APP_VERSION = "00b7aedab834";
const layout = document.getElementById("app-layout");
const indexPanel = document.getElementById("project-index");
const cardHost = document.querySelector("[data-project-cards]");
const errorBox = document.querySelector("[data-project-error]");
const viewer = document.getElementById("viewer");
const projectsButton = document.querySelector('[data-action="projects"]');
const projectsTab = document.getElementById("tab-projects");

let projects = [];
let loadedId = null;

function versioned(path) {
  return path + (path.includes("?") ? "&" : "?") + "v=" + APP_VERSION;
}

function routeFromHash() {
  const value = window.location.hash || "";
  if (value === "#/projects" || value === "" || value === "#") {
    return { kind: "index", id: null };
  }
  const prefix = "#/project/";
  if (value.startsWith(prefix)) {
    return { kind: "project", id: decodeURIComponent(value.slice(prefix.length)) };
  }
  return { kind: "unknown", id: null };
}

function showError(message) {
  if (!errorBox) return;
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function clearError() {
  if (!errorBox) return;
  errorBox.textContent = "";
  errorBox.hidden = true;
}

function applyRoute() {
  const route = routeFromHash();
  if (route.kind === "unknown") {
    layout.hidden = true;
    indexPanel.hidden = false;
    showError(`Unknown route: ${window.location.hash}`);
    return false;
  }
  if (route.kind === "index" || !loadedId) {
    layout.hidden = true;
    indexPanel.hidden = false;
    clearError();
    return true;
  }
  layout.hidden = false;
  indexPanel.hidden = true;
  clearError();
  return true;
}

function renderCards() {
  if (!cardHost) return;
  cardHost.replaceChildren();
  for (const entry of projects) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "project-index__card";
    card.dataset.project = entry.id;
    const label = document.createElement("strong");
    label.textContent = entry.title || entry.id;
    const detail = document.createElement("small");
    detail.textContent = entry.summary || "";
    card.append(label, detail);
    card.addEventListener("click", () => {
      window.location.hash = `#/project/${encodeURIComponent(entry.id)}`;
    });
    cardHost.append(card);
  }
}

async function loadProjects() {
  const response = await fetch(versioned("./projects.json"));
  if (!response.ok) throw new Error(`Project index HTTP ${response.status}`);
  const data = await response.json();
  if (!data || !Array.isArray(data.projects) || data.projects.length === 0) {
    throw new Error("Project index contains no projects");
  }
  projects = data.projects;
  renderCards();
}

function findProject(id) {
  return projects.find((entry) => entry.id === id) || null;
}

function mountProject(id) {
  const entry = findProject(id);
  if (!entry) {
    showError(`Unknown project: ${id}`);
    return;
  }
  mounted = true;
  mountLayeredViewer(viewer, {
    manifestUrl: versioned(entry.path),
    figureUrl: null,
    version: APP_VERSION,
    projectId: id,
  });
  loadedId = id;
}

let mounted = false;

async function start() {
  try {
    await loadProjects();
  } catch (error) {
    layout.hidden = true;
    indexPanel.hidden = false;
    showError(error.message);
    console.error(error);
    return;
  }
  const route = routeFromHash();
  if (route.kind === "unknown") {
    applyRoute();
    return;
  }
  const targetId = route.kind === "project" ? route.id : projects[0].id;
  if (!findProject(targetId)) {
    showError(`Unknown project: ${targetId}`);
    indexPanel.hidden = false;
    layout.hidden = true;
    return;
  }
  if (!mounted) mountProject(targetId);
  applyRoute();
}

function openIndex() {
  window.location.hash = "#/projects";
  layout.hidden = true;
  indexPanel.hidden = false;
}

projectsButton?.addEventListener("click", openIndex);
projectsTab?.addEventListener("click", openIndex);
window.addEventListener("hashchange", () => {
  const route = routeFromHash();
  if (route.kind === "project" && route.id !== loadedId) {
    window.location.reload();
    return;
  }
  applyRoute();
});

start().catch((error) => {
  showError(error.message);
  console.error(error);
});
