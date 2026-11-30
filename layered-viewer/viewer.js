import * as THREE from "three";
import { GLTFLoader } from "./vendor/GLTFLoader.js";
import { mountFigureGallery } from "./figure-gallery.js?v=bd1e32399d14";

const CAMERA_TARGET = new THREE.Vector3(0, -0.05, 0);
const YAW_AXIS = new THREE.Vector3(0, 1, 0);
const PITCH_AXIS = new THREE.Vector3(1, 0, 0);
const ROLL_AXIS = new THREE.Vector3(0, 0, 1);
const BASE_FOV = 35;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 20;

export function mountLayeredViewer(container, options) {
  const manifestUrl = options.manifestUrl;
  const version = options.version || "";
  const canvas = container.querySelector(".object-viewer__canvas");
  const poster = container.querySelector(".object-viewer__poster");
  const status = container.querySelector(".object-viewer__status");
  const errorBox = container.querySelector(".object-viewer__error");
  const autoButton = container.querySelector('[data-action="auto"]');
  const resetButton = container.querySelector('[data-action="reset"]');
  const zoomInButton = container.querySelector('[data-action="zoom-in"]');
  const zoomOutButton = container.querySelector('[data-action="zoom-out"]');
  const navButton = container.querySelector('[data-action="nav-ball"]');
  const navBall = container.querySelector(".object-viewer__navball");
  const annotationLayer = container.querySelector(".layered-viewer__annotations");
  const helpButton = container.querySelector('[data-action="help"]');
  const helpDialog = document.getElementById("viewer-help-dialog");
  const helpClose = document.querySelector('[data-action="help-close"]');
  const selectionPanel = document.getElementById("selection-info");
  const selectionTitle = document.getElementById("selection-title");
  const selectionBody = document.getElementById("selection-body");
  const selectionClose = document.getElementById("selection-close");
  const panel = document.querySelector(".layer-panel");
  const panelTitle = panel.querySelector("[data-panel-title]");
  const panelDescription = panel.querySelector("[data-panel-description]");
  const layerHost = panel.querySelector("[data-layer-controls]");
  const presetHost = panel.querySelector("[data-preset-controls]");
  const metadataHost = panel.querySelector("[data-project-metadata]");
  const modeLabel = container.querySelector("[data-presentation-mode]");
  const galleryTab = document.getElementById("tab-gallery");

  if (!canvas || !navBall || !annotationLayer || !layerHost || !presetHost) {
    throw new Error("Viewer canvas, nav ball, layer host or preset host is missing");
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.01, 200);
  camera.position.set(0, 0.35, 5.2);
  camera.lookAt(CAMERA_TARGET);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.autoClear = false;
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const hemisphere = new THREE.HemisphereLight(0xffffff, 0x778899, 1.65);
  scene.add(hemisphere);
  const keyLight = new THREE.DirectionalLight(0xffffff, 3.0);
  keyLight.position.set(-3, 5, 4);
  scene.add(keyLight);
  const fillLight = new THREE.DirectionalLight(0xbfd7ff, 0.72);
  fillLight.position.set(3, 1.5, -2);
  scene.add(fillLight);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(20, 20),
    new THREE.ShadowMaterial({ opacity: 0.2 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -2;
  ground.receiveShadow = true;
  ground.visible = false;
  scene.add(ground);

  const turntable = new THREE.Group();
  const normalized = new THREE.Group();
  turntable.add(normalized);
  scene.add(turntable);

  const navScene = new THREE.Scene();
  const navCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  navCamera.position.set(0, 0, 3);
  const navRoot = new THREE.Group();
  navScene.add(navRoot);
  const navSphere = new THREE.Mesh(
    new THREE.SphereGeometry(0.76, 48, 32),
    new THREE.MeshBasicMaterial({
      color: 0x1e212b,
      transparent: true,
      opacity: 0.22,
      side: THREE.FrontSide,
      depthWrite: true,
    }),
  );
  navSphere.renderOrder = 1;
  navRoot.add(navSphere);

  function createCardinalRing(axis, color) {
    const points = [];
    for (let index = 0; index < 96; index += 1) {
      const angle = (index / 96) * Math.PI * 2;
      const cosine = Math.cos(angle) * 0.82;
      const sine = Math.sin(angle) * 0.82;
      if (axis === "X") points.push(new THREE.Vector3(0, cosine, sine));
      if (axis === "Y") points.push(new THREE.Vector3(cosine, 0, sine));
      if (axis === "Z") points.push(new THREE.Vector3(cosine, sine, 0));
    }
    const curve = new THREE.CatmullRomCurve3(points, true);
    const ring = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 96, 0.022, 6, true),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    ring.renderOrder = 2;
    ring.userData.axis = axis;
    ring.userData.baseColor = color;
    navRoot.add(ring);
    return ring;
  }

  const navRingMeshes = {
    X: createCardinalRing("X", 0xc1121f),
    Y: createCardinalRing("Y", 0x2b9348),
    Z: createCardinalRing("Z", 0x0077b6),
  };

  const defaultEuler = new THREE.Euler(0, 0, 0, "YXZ");
  const defaultQuaternion = new THREE.Quaternion().setFromEuler(defaultEuler);
  const targetQuaternion = defaultQuaternion.clone();
  const currentQuaternion = defaultQuaternion.clone();
  const yawDelta = new THREE.Quaternion();
  const pitchDelta = new THREE.Quaternion();
  const rollDelta = new THREE.Quaternion();
  const targetPan = new THREE.Vector3();
  const currentPan = new THREE.Vector3();
  turntable.quaternion.copy(currentQuaternion);

  const raycaster = new THREE.Raycaster();
  raycaster.params.Points.threshold = 0.035;
  raycaster.params.Line.threshold = 0.025;
  const navRaycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const navPointer = new THREE.Vector2();
  const projection = new THREE.Vector3();
  const worldPoint = new THREE.Vector3();

  let targetFov = BASE_FOV;
  let currentFov = BASE_FOV;
  let ready = false;
  let autoRotate = false;
  let rightRotating = false;
  let panning = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let lastCanvasSphere = null;
  let lastMiddleClick = 0;
  let leftDown = null;
  let recenterCount = 0;
  let selectionCount = 0;
  let navBallVisible = false;
  let navDragging = false;
  let navAxis = null;
  let lastNavSphere = null;
  let lastNavAngle = 0;
  let navDragCount = 0;
  let navHighlight = null;
  let annotationsVisible = true;
  let selectedAnnotation = null;
  let activePreset = null;
  let defaultViewId = null;
  let activePanel = "layers";
  let manifest = null;
  let presentationMode = null;
  let crsLabel = "project coordinate frame";
  let figureGallery = null;
  let fitScale = 3.4;
  let orderedLayers = [];
  const presets = {};
  const layers = new Map();
  const layerDefs = new Map();
  const layerRender = new Map();
  const anchors = new Map();
  const annotationElements = new Map();
  const layerKeyMap = {};

  function showError(error) {
    const message = error instanceof Error ? error.message : String(error);
    container.classList.add("has-error");
    container.dataset.state = "error";
    if (status) status.hidden = true;
    if (errorBox) {
      errorBox.textContent = `Unable to load the viewer: ${message}`;
      errorBox.hidden = false;
    }
    console.error(error);
  }

  function resolveUrl(path, baseUrl) {
    const base = new URL(baseUrl, window.location.href);
    base.search = "";
    return new URL(path, base).toString();
  }

  function withVersion(url) {
    return url + (version ? `?v=${version}` : "");
  }

  function assetFilename(path) {
    return String(path).split(/[\\/]/).pop();
  }

  function sourceFilename(path) {
    return String(path || "").split(/[\\/]/).pop();
  }

  function colorToHex(value) {
    if (typeof value === "number") return value;
    if (typeof value === "string" && value.startsWith("#")) {
      return Number.parseInt(value.slice(1), 16);
    }
    return 0x7d8d99;
  }

  function defaultRender(kind) {
    if (kind === "points") {
      return { color: "#a9c9d8", size: 0.06, transparent: true, depthTest: true, depthWrite: false };
    }
    if (kind === "lines") {
      return { color: "#00a8e8", transparent: true, depthTest: false, depthWrite: false };
    }
    return { color: "#7d8d99", transparent: false, depthTest: true, depthWrite: true };
  }

  function applyPresentationMode(mode) {
    if (mode !== "object" && mode !== "scene") {
      throw new Error("Project manifest has an invalid presentation.mode");
    }
    presentationMode = mode;
    const objectMode = mode === "object";
    renderer.shadowMap.enabled = objectMode;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMappingExposure = objectMode ? 1.1 : 1.05;
    hemisphere.intensity = objectMode ? 1.5 : 1.8;
    keyLight.intensity = objectMode ? 3.1 : 2.4;
    keyLight.position.set(...(objectMode ? [-3, 5, 4] : [0, 6, 0]));
    keyLight.castShadow = objectMode;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -3;
    keyLight.shadow.camera.right = 3;
    keyLight.shadow.camera.top = 3;
    keyLight.shadow.camera.bottom = -3;
    keyLight.shadow.camera.near = 0.1;
    keyLight.shadow.camera.far = 15;
    keyLight.shadow.bias = -0.0002;
    keyLight.shadow.normalBias = 0.02;
    fillLight.intensity = objectMode ? 0.75 : 0.35;
    ground.visible = objectMode;
    ground.position.y = -fitScale * 0.62 - 0.05;
    container.classList.toggle("mode-object", objectMode);
    container.classList.toggle("mode-scene", !objectMode);
    container.dataset.mode = mode;
    if (modeLabel) {
      modeLabel.textContent = objectMode ? "Object lightbox" : "Scene";
      modeLabel.hidden = false;
    }
  }

  function sphereFromPoint(clientX, clientY, bounds, radius) {
    const dx = (clientX - (bounds.left + bounds.width / 2)) / Math.max(1, radius);
    const dy = -((clientY - (bounds.top + bounds.height / 2)) / Math.max(1, radius));
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared <= 1) {
      return new THREE.Vector3(dx, dy, Math.sqrt(1 - lengthSquared));
    }
    const length = Math.sqrt(lengthSquared);
    return new THREE.Vector3(dx / length, dy / length, 0);
  }

  function setAutoRotate(value) {
    autoRotate = Boolean(value);
    autoButton.setAttribute("aria-pressed", String(autoRotate));
  }

  function setNavHighlight(axis) {
    navHighlight = axis;
    for (const [name, ring] of Object.entries(navRingMeshes)) {
      ring.material.color.setHex(name === axis ? 0xffffff : ring.userData.baseColor);
      ring.material.opacity = name === axis ? 1 : 0.82;
    }
    navSphere.material.opacity = axis === "BALL" ? 0.4 : 0.22;
  }

  function setNavBall(value) {
    navBallVisible = Boolean(value);
    navBall.hidden = !navBallVisible;
    navButton.setAttribute("aria-pressed", String(navBallVisible));
    if (!navBallVisible) setNavHighlight(null);
  }

  function setZoomFactor(factor) {
    targetFov = BASE_FOV / Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, factor));
  }

  function zoomBy(multiplier) {
    setZoomFactor((BASE_FOV / targetFov) * multiplier);
  }

  function rotateBy(yaw, pitch, roll = 0) {
    if (yaw) {
      yawDelta.setFromAxisAngle(YAW_AXIS, yaw);
      targetQuaternion.premultiply(yawDelta);
    }
    if (pitch) {
      pitchDelta.setFromAxisAngle(PITCH_AXIS, pitch);
      targetQuaternion.premultiply(pitchDelta);
    }
    if (roll) {
      rollDelta.setFromAxisAngle(ROLL_AXIS, roll);
      targetQuaternion.premultiply(rollDelta);
    }
    targetQuaternion.normalize();
  }

  function panBy(deltaX, deltaY) {
    const distance = camera.position.distanceTo(CAMERA_TARGET);
    const worldHeight = 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const unitsPerPixel = worldHeight / Math.max(1, container.clientHeight);
    targetPan.x += deltaX * unitsPerPixel;
    targetPan.y -= deltaY * unitsPerPixel;
  }

  function visibleLayerRoots() {
    return [...layers.entries()].filter(([id]) => layerDefs.get(id)?.kind !== "annotations" && layers.get(id).visible).map(([, root]) => root);
  }

  function pointerRay(event) {
    const bounds = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
    pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    return raycaster.intersectObjects(visibleLayerRoots(), true);
  }

  function recenterFromPointer(event) {
    const hits = pointerRay(event);
    targetPan.copy(hits.length ? CAMERA_TARGET.clone().sub(hits[0].point) : new THREE.Vector3());
    recenterCount += 1;
  }

  function showSelection(title, body) {
    selectionTitle.textContent = title;
    selectionBody.textContent = body;
    selectionPanel.hidden = false;
    selectionCount += 1;
  }

  function clearSelection() {
    selectedAnnotation = null;
    selectionPanel.hidden = true;
    for (const element of annotationElements.values()) element.button.classList.remove("is-selected");
  }

  function selectFromPointer(event) {
    const hits = pointerRay(event);
    if (!hits.length) {
      clearSelection();
      return;
    }
    let object = hits[0].object;
    while (object && !object.userData.layer) object = object.parent;
    const layerId = object?.userData.layer;
    if (!layerId) return;
    const def = layerDefs.get(layerId);
    const label = def?.title || layerId;
    showSelection(label, `Picked from the visible ${label.toLowerCase()} layer. Coordinates remain in the ${crsLabel}.`);
  }

  function panForAnchor(anchor, quaternion) {
    if (!anchor) return new THREE.Vector3();
    normalized.updateMatrix();
    const local = anchor.position.clone().applyMatrix4(normalized.matrix).applyQuaternion(quaternion);
    return CAMERA_TARGET.clone().sub(local);
  }

  function focusAnnotation(identifier) {
    const anchor = anchors.get(identifier);
    if (!anchor) return;
    targetPan.copy(panForAnchor(anchor, targetQuaternion));
    setZoomFactor(Math.max(BASE_FOV / targetFov, 4.5));
  }

  function selectAnnotation(record) {
    selectedAnnotation = record.id;
    for (const [identifier, element] of annotationElements) {
      element.button.classList.toggle("is-selected", identifier === record.id);
    }
    const featureText = typeof record.features === "number"
      ? `${record.features} source feature${record.features === 1 ? "" : "s"}. `
      : "";
    const anchorValues = Array.isArray(record.osgb) ? record.osgb : record.local;
    const anchorText = Array.isArray(anchorValues)
      ? `Anchor: ${anchorValues.map((value) => Number(value).toFixed(3)).join(", ")}.`
      : "";
    showSelection(record.label, `${featureText}${sourceFilename(record.source)}. ${anchorText}`);
    focusAnnotation(record.id);
  }

  function setPanelTab(identifier) {
    activePanel = identifier;
    for (const button of panel.querySelectorAll("[data-panel-tab]")) {
      const selected = button.dataset.panelTab === identifier;
      button.classList.toggle("is-active", selected);
      button.setAttribute("aria-selected", String(selected));
    }
    for (const content of panel.querySelectorAll("[data-panel-content]")) {
      content.hidden = content.dataset.panelContent !== identifier;
    }
    const titles = { layers: "Scene layers", gallery: "Survey figures", details: "Project details" };
    const descriptions = {
      layers: "Toggle independently. Opacity applies to the selected geometry layer.",
      gallery: "Curated technical figures for this project.",
      details: "Project identity, coordinate frame and source provenance.",
    };
    if (panelTitle) panelTitle.textContent = titles[identifier] || "Scene layers";
    if (panelDescription) panelDescription.textContent = descriptions[identifier] || descriptions.layers;
  }

  function setLayerVisible(identifier, visible) {
    const checkbox = panel.querySelector(`[data-layer="${identifier}"]`);
    if (checkbox) checkbox.checked = Boolean(visible);
    const def = layerDefs.get(identifier);
    if (def?.kind === "annotations") {
      annotationsVisible = Boolean(visible);
      annotationLayer.hidden = !annotationsVisible;
      if (!annotationsVisible) {
        for (const element of annotationElements.values()) {
          element.dot.hidden = true;
          element.button.hidden = true;
        }
      }
      return;
    }
    if (layers.has(identifier)) layers.get(identifier).visible = Boolean(visible);
  }

  function setLayerOpacity(identifier, opacity) {
    const root = layers.get(identifier);
    if (!root) return;
    const render = layerRender.get(identifier) || {};
    root.traverse((child) => {
      if (!child.material) return;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        material.opacity = opacity;
        material.transparent = opacity < 0.999 || Boolean(render.transparent);
        material.depthWrite = Boolean(render.depthWrite) && opacity >= 0.999;
        material.needsUpdate = true;
      }
    });
    const value = panel.querySelector(`[data-layer="${identifier}"]`)?.closest(".layer-control")?.querySelector(".layer-control__value");
    if (value) value.textContent = opacity.toFixed(2);
  }

  function applyPreset(identifier, immediate = false) {
    const preset = presets[identifier];
    if (!preset) return;
    activePreset = identifier;
    const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(...preset.rotation, "YXZ"));
    targetQuaternion.copy(quaternion);
    targetPan.copy(panForAnchor(anchors.get(preset.anchor), quaternion));
    setZoomFactor(preset.zoom);
    if (immediate) {
      currentQuaternion.copy(quaternion);
      currentPan.copy(targetPan);
      turntable.quaternion.copy(currentQuaternion);
      turntable.position.copy(currentPan);
    }
    for (const button of presetHost.querySelectorAll("[data-preset]")) {
      button.classList.toggle("is-active", button.dataset.preset === identifier);
    }
  }

  function reset() {
    if (defaultViewId) applyPreset(defaultViewId);
    setAutoRotate(false);
  }

  function navAxisFromEvent(event) {
    const bounds = navBall.getBoundingClientRect();
    navPointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
    navPointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
    navRoot.updateMatrixWorld(true);
    navRaycaster.setFromCamera(navPointer, navCamera);
    const hits = navRaycaster.intersectObjects([...Object.values(navRingMeshes), navSphere], false);
    for (const hit of hits) {
      if (hit.object === navSphere) return "BALL";
      const localPoint = navRoot.worldToLocal(hit.point.clone());
      if (localPoint.z >= -0.05) return hit.object.userData.axis;
    }
    return null;
  }

  function navAngleFromEvent(event) {
    const bounds = navBall.getBoundingClientRect();
    return Math.atan2(
      event.clientY - (bounds.top + bounds.height / 2),
      event.clientX - (bounds.left + bounds.width / 2),
    );
  }

  function prepareLayer(def, model) {
    const root = model;
    root.name = def.layer_id;
    root.userData.layer = def.layer_id;
    const render = { ...defaultRender(def.kind), ...(def.render || {}) };
    const color = colorToHex(render.color);
    root.traverse((child) => {
      child.userData.layer = def.layer_id;
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        if (!child.geometry.attributes.normal) child.geometry.computeVertexNormals();
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        for (const material of materials) {
          material.side = THREE.DoubleSide;
          material.roughness = 0.92;
          material.metalness = 0;
        }
        child.renderOrder = 0;
      }
      if (child.isPoints) {
        const hasColors = Boolean(child.geometry.attributes.color);
        child.material = new THREE.PointsMaterial({
          size: Number(render.size) || 0.06,
          sizeAttenuation: true,
          vertexColors: hasColors,
          color: hasColors ? 0xffffff : color,
          transparent: true,
          opacity: 1,
          depthTest: render.depthTest !== false,
          depthWrite: Boolean(render.depthWrite),
          toneMapped: false,
        });
        child.renderOrder = 2;
      }
      if (child.isLineSegments || child.isLine) {
        child.material = new THREE.LineBasicMaterial({
          color,
          transparent: true,
          opacity: 1,
          depthTest: render.depthTest !== false,
          depthWrite: false,
          toneMapped: false,
        });
        child.renderOrder = 3;
      }
    });
    normalized.add(root);
    layers.set(def.layer_id, root);
    layerDefs.set(def.layer_id, def);
    layerRender.set(def.layer_id, render);
  }

  function buildControls(manifestData) {
    layerHost.replaceChildren();
    for (const def of orderedLayers) {
      const control = document.createElement("div");
      control.className = "layer-control";
      const row = document.createElement("div");
      row.className = "layer-control__row";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.id = `layer-${def.layer_id}`;
      checkbox.dataset.layer = def.layer_id;
      checkbox.disabled = true;
      const label = document.createElement("label");
      label.htmlFor = checkbox.id;
      label.textContent = def.title || def.layer_id;
      const swatch = document.createElement("span");
      swatch.className = "layer-swatch";
      swatch.style.setProperty("--swatch", (def.render || {}).color || defaultRender(def.kind).color);
      row.append(checkbox, label, swatch);
      control.append(row);
      if (def.kind !== "annotations") {
        const range = document.createElement("input");
        range.type = "range";
        range.min = "0";
        range.max = "1";
        range.step = "0.01";
        range.value = String(def.default_opacity ?? 1);
        range.dataset.opacity = def.layer_id;
        range.setAttribute("aria-label", `${def.title || def.layer_id} opacity`);
        range.disabled = true;
        const value = document.createElement("span");
        value.className = "layer-control__value";
        value.textContent = Number(range.value).toFixed(2);
        range.addEventListener("input", () => {
          value.textContent = Number.parseFloat(range.value).toFixed(2);
          setLayerOpacity(def.layer_id, Number.parseFloat(range.value));
        });
        control.append(range, value);
      }
      checkbox.addEventListener("change", () => setLayerVisible(def.layer_id, checkbox.checked));
      layerHost.append(control);
    }
  }

  function buildPresets(views, defaultView) {
    presetHost.replaceChildren();
    const entries = Object.entries(views || {}).sort((left, right) => {
      const orderLeft = left[1]?.order ?? Number.MAX_SAFE_INTEGER;
      const orderRight = right[1]?.order ?? Number.MAX_SAFE_INTEGER;
      if (orderLeft !== orderRight) return orderLeft - orderRight;
      return String(left[0]).localeCompare(String(right[0]));
    });
    let index = 1;
    for (const [key, preset] of entries) {
      presets[key] = preset;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.preset = key;
      button.textContent = `Preset ${index}`;
      button.title = preset?.title || "";
      button.setAttribute("aria-label", `${button.textContent}: ${preset?.title || ""}`);
      button.disabled = true;
      presetHost.append(button);
      index += 1;
    }
    const resetButtonControl = document.createElement("button");
    resetButtonControl.type = "button";
    resetButtonControl.dataset.preset = defaultView;
    resetButtonControl.dataset.resetView = "true";
    resetButtonControl.textContent = "Reset view";
    resetButtonControl.disabled = true;
    presetHost.append(resetButtonControl);
  }

  function appendMetadataField(label, value) {
    if (value === null || value === undefined || value === "") return;
    const text = Array.isArray(value)
      ? value.map((item) => String(item)).join(", ")
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
    const row = document.createElement("div");
    row.className = "project-metadata__row";
    const term = document.createElement("dt");
    term.textContent = label;
    const detail = document.createElement("dd");
    detail.textContent = text;
    row.append(term, detail);
    const target = metadataHost.querySelector(".project-metadata__list") || metadataHost;
    target.append(row);
  }

  function buildMetadata(manifestData) {
    if (!metadataHost) return;
    metadataHost.replaceChildren();
    const list = document.createElement("dl");
    list.className = "project-metadata__list";
    metadataHost.append(list);
    const projectInfo = manifestData.project || {};
    appendMetadataField("Title", projectInfo.title);
    appendMetadataField("Subtitle", projectInfo.subtitle);
    appendMetadataField("Project ID", manifestData.project_id);
    appendMetadataField("Presentation mode", manifestData.presentation?.mode === "object" ? "Object lightbox" : "Scene");
    appendMetadataField("Description", projectInfo.description);
    appendMetadataField("Revision", manifestData.revision);
    appendMetadataField("Coordinate system", manifestData.crs?.label || manifestData.crs?.code);
    appendMetadataField("CRS code", manifestData.crs?.code);
    appendMetadataField("Units", manifestData.crs?.units);
    appendMetadataField("Origin", manifestData.origin);
    appendMetadataField("Axis mapping", manifestData.axis_mapping);

    const sources = Array.isArray(projectInfo.source_files) ? projectInfo.source_files : [];
    if (sources.length > 0) {
      const heading = document.createElement("h4");
      heading.textContent = "Source files";
      const items = document.createElement("ul");
      items.className = "project-metadata__paths";
      for (const source of sources) {
        const item = document.createElement("li");
        const label = source.kind ? `${source.kind}: ` : "";
        const note = source.note ? ` (${source.note})` : "";
        item.textContent = `${label}${source.path || ""}${note}`;
        items.append(item);
      }
      metadataHost.append(heading, items);
    }

    const runtimePaths = [];
    const annotationsPath = typeof manifestData.annotations === "string" ? manifestData.annotations : manifestData.annotations?.path;
    const figuresPath = typeof manifestData.figures === "string" ? manifestData.figures : manifestData.figures?.path;
    if (annotationsPath) runtimePaths.push(`Annotations: ${annotationsPath}`);
    if (figuresPath) runtimePaths.push(`Figures: ${figuresPath}`);
    for (const layer of manifestData.layers || []) {
      if (layer.asset) runtimePaths.push(`${layer.title || layer.layer_id}: ${layer.asset}`);
    }
    if (runtimePaths.length > 0) {
      const heading = document.createElement("h4");
      heading.textContent = "Runtime data";
      const items = document.createElement("ul");
      items.className = "project-metadata__paths";
      for (const value of runtimePaths) {
        const item = document.createElement("li");
        item.textContent = value;
        items.append(item);
      }
      metadataHost.append(heading, items);
    }

    const provenance = manifestData.provenance || {};
    for (const key of Object.keys(provenance).sort()) {
      appendMetadataField(key.replace(/_/g, " "), provenance[key]);
    }
  }

  function buildAnnotations(data) {
    const records = Array.isArray(data) ? data : (data?.annotations || []);
    for (const record of records) {
      const anchor = new THREE.Object3D();
      anchor.position.fromArray(record.local);
      normalized.add(anchor);
      anchors.set(record.id, anchor);

      const dot = document.createElement("span");
      dot.className = "layered-viewer__annotation-dot";
      dot.hidden = true;
      annotationLayer.append(dot);

      const button = document.createElement("button");
      button.type = "button";
      button.className = "layered-viewer__annotation";
      button.textContent = record.label;
      button.dataset.annotation = record.id;
      button.hidden = true;
      button.addEventListener("click", () => selectAnnotation(record));
      annotationLayer.append(button);
      annotationElements.set(record.id, { anchor, dot, button, record });
    }
  }

  function updateAnnotations() {
    if (!ready || !annotationsVisible) return;
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    camera.updateMatrixWorld();
    for (const element of annotationElements.values()) {
      element.anchor.getWorldPosition(worldPoint);
      projection.copy(worldPoint).project(camera);
      const visible = projection.z >= -1 && projection.z <= 1 && Math.abs(projection.x) <= 1.08 && Math.abs(projection.y) <= 1.08;
      element.dot.hidden = !visible;
      element.button.hidden = !visible;
      if (!visible) continue;
      const x = (projection.x * 0.5 + 0.5) * width;
      const y = (-projection.y * 0.5 + 0.5) * height;
      const offset = element.record.offset || [18, -24];
      element.dot.style.transform = `translate(${x - 4}px, ${y - 4}px)`;
      const labelX = Math.min(width - element.button.offsetWidth - 8, Math.max(8, x + offset[0]));
      const labelY = Math.min(height - element.button.offsetHeight - 8, Math.max(8, y + offset[1]));
      element.button.style.transform = `translate(${labelX}px, ${labelY}px)`;
    }
  }

  async function loadAll() {
    const response = await fetch(manifestUrl);
    if (!response.ok) throw new Error(`Project manifest HTTP ${response.status}`);
    manifest = await response.json();
    const views = manifest.views || {};
    if (Object.keys(views).length === 0) throw new Error("Project manifest has no view presets");
    defaultViewId = manifest.defaults?.view || null;
    if (!defaultViewId || !views[defaultViewId]) throw new Error("Project manifest has an invalid default view");
    crsLabel = manifest.crs?.label || manifest.coordinate_system || "project coordinate frame";
    orderedLayers = Array.isArray(manifest.layers) ? manifest.layers : [];
    if (orderedLayers.length === 0) throw new Error("Project manifest has no layers");
    for (const def of orderedLayers) {
      if (!def.layer_id || !def.kind) throw new Error("Project manifest layer is missing layer_id or kind");
      layerDefs.set(def.layer_id, def);
    }
    const presentation = manifest.presentation || {};
    fitScale = Number(presentation.fit_scale) || 3.4;
    applyPresentationMode(presentation.mode);
    const rotation = Array.isArray(presentation.rotation) ? presentation.rotation : [0, 0, 0];
    const defaultEulerLoaded = new THREE.Euler(rotation[0], rotation[1], rotation[2], "YXZ");
    const loadedQuaternion = new THREE.Quaternion().setFromEuler(defaultEulerLoaded);
    targetQuaternion.copy(loadedQuaternion);
    currentQuaternion.copy(loadedQuaternion);
    turntable.quaternion.copy(currentQuaternion);
    if (typeof presentation.nav_ball_default === "boolean") setNavBall(presentation.nav_ball_default);
    if (presentation.poster && poster) poster.src = withVersion(resolveUrl(presentation.poster, manifestUrl));

    const projectInfo = manifest.project || {};
    document.title = `${projectInfo.title || "Viewer"} - Layered Viewer`;
    const projectHeader = document.querySelector(".page-header");
    if (projectHeader) projectHeader.hidden = !projectInfo.title && !projectInfo.subtitle;
    const projectTitle = document.querySelector("[data-project-title]");
    if (projectTitle) {
      projectTitle.textContent = projectInfo.title || "";
      projectTitle.hidden = !projectInfo.title;
    }
    const projectSubtitle = document.querySelector("[data-project-subtitle]");
    if (projectSubtitle) {
      projectSubtitle.textContent = projectInfo.subtitle || "";
      projectSubtitle.hidden = !projectInfo.subtitle;
    }

    buildMetadata(manifest);
    buildControls(manifest);
    buildPresets(views, defaultViewId);
    const annotationsPath = typeof manifest.annotations === "string" ? manifest.annotations : manifest.annotations?.path;
    const figuresPath = typeof manifest.figures === "string" ? manifest.figures : manifest.figures?.path;
    figureGallery = figuresPath
      ? mountFigureGallery(container, { url: withVersion(resolveUrl(figuresPath, manifestUrl)), version: "" })
      : null;
    if (!figureGallery && galleryTab) galleryTab.hidden = true;

    const loader = new GLTFLoader();
    for (const def of orderedLayers) {
      if (def.kind === "annotations") continue;
      if (!def.asset) throw new Error(`Layer is missing an asset: ${def.layer_id}`);
      status.textContent = `Loading ${(def.title || def.layer_id).toLowerCase()}...`;
      const url = withVersion(resolveUrl(def.asset, manifestUrl));
      const gltf = await loader.loadAsync(url);
      prepareLayer(def, gltf.scene);
    }

    const geometryDefs = orderedLayers.filter((def) => def.kind !== "annotations");
    const bounds = new THREE.Box3();
    let hasBounds = false;
    const meshDef = geometryDefs.find((def) => def.kind === "mesh");
    if (meshDef && layers.has(meshDef.layer_id)) {
      bounds.setFromObject(layers.get(meshDef.layer_id));
      hasBounds = true;
    } else {
      for (const def of geometryDefs) {
        const root = layers.get(def.layer_id);
        if (!root) continue;
        const layerBounds = new THREE.Box3().setFromObject(root);
        if (layerBounds.isEmpty()) continue;
        bounds.union(layerBounds);
        hasBounds = true;
      }
    }
    if (!hasBounds || bounds.isEmpty()) throw new Error("No layer has usable geometry");
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const maxDimension = Math.max(size.x, size.y, size.z);
    if (!Number.isFinite(maxDimension) || maxDimension <= 0) throw new Error("Layers have no usable extent");
    const scale = fitScale / maxDimension;
    normalized.scale.setScalar(scale);
    normalized.position.copy(center).multiplyScalar(-scale);

    let annotationData = { annotations: [] };
    if (annotationsPath) {
      const annotationsResponse = await fetch(withVersion(resolveUrl(annotationsPath, manifestUrl)));
      if (!annotationsResponse.ok) throw new Error(`Annotations HTTP ${annotationsResponse.status}`);
      annotationData = await annotationsResponse.json();
    }
    buildAnnotations(annotationData);
    normalized.updateMatrixWorld(true);

    const layerDefaults = manifest.defaults?.layers || {};
    for (const def of orderedLayers) {
      const layerDefault = layerDefaults[def.layer_id] || {};
      const checkbox = panel.querySelector(`[data-layer="${def.layer_id}"]`);
      const range = panel.querySelector(`[data-opacity="${def.layer_id}"]`);
      const visible = typeof layerDefault.visible === "boolean" ? layerDefault.visible : Boolean(def.default_visibility);
      if (checkbox) checkbox.checked = visible;
      setLayerVisible(def.layer_id, visible);
      const opacity = typeof layerDefault.opacity === "number" ? layerDefault.opacity : Number(def.default_opacity ?? 1);
      if (range) range.value = String(opacity);
      setLayerOpacity(def.layer_id, opacity);
    }

    ready = true;
    container.classList.add("is-ready");
    container.classList.remove("has-error");
    container.dataset.state = "ready";
    status.hidden = true;
    errorBox.hidden = true;
    for (const button of container.querySelectorAll("[data-action]")) button.disabled = false;
    for (const input of panel.querySelectorAll("[data-layer], [data-opacity], [data-preset]")) input.disabled = false;
    applyPreset(defaultViewId, true);
    for (let index = 0; index < Math.min(5, orderedLayers.length); index += 1) {
      layerKeyMap[String(index + 1)] = orderedLayers[index].layer_id;
    }
    resize();
  }

  for (const button of panel.querySelectorAll("[data-panel-tab]")) {
    button.addEventListener("click", () => setPanelTab(button.dataset.panelTab));
  }
  setNavBall(false);

  canvas.addEventListener("pointerdown", (event) => {
    if (!ready) return;
    if (event.button === 1) {
      event.preventDefault();
      const now = performance.now();
      if (now - lastMiddleClick < 350) {
        panning = false;
        recenterFromPointer(event);
        lastMiddleClick = 0;
      } else {
        lastMiddleClick = now;
        panning = true;
        lastPointerX = event.clientX;
        lastPointerY = event.clientY;
      }
      canvas.setPointerCapture(event.pointerId);
      canvas.focus({ preventScroll: true });
      return;
    }
    if (event.button === 2) {
      event.preventDefault();
      rightRotating = true;
      const bounds = canvas.getBoundingClientRect();
      lastCanvasSphere = sphereFromPoint(event.clientX, event.clientY, bounds, Math.min(bounds.width, bounds.height) * 0.45);
      canvas.setPointerCapture(event.pointerId);
      canvas.focus({ preventScroll: true });
      return;
    }
    if (event.button === 0) {
      leftDown = { x: event.clientX, y: event.clientY };
      canvas.focus({ preventScroll: true });
      event.preventDefault();
    }
  });

  canvas.addEventListener("pointermove", (event) => {
    if (panning) {
      panBy(event.clientX - lastPointerX, event.clientY - lastPointerY);
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      return;
    }
    if (rightRotating) {
      const bounds = canvas.getBoundingClientRect();
      const sphere = sphereFromPoint(event.clientX, event.clientY, bounds, Math.min(bounds.width, bounds.height) * 0.45);
      targetQuaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(lastCanvasSphere, sphere)).normalize();
      lastCanvasSphere = sphere;
    }
  });

  function endCanvasDrag(event) {
    if (leftDown && Math.hypot(event.clientX - leftDown.x, event.clientY - leftDown.y) < 5) {
      selectFromPointer(event);
    }
    leftDown = null;
    panning = false;
    rightRotating = false;
    lastCanvasSphere = null;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  }
  canvas.addEventListener("pointerup", endCanvasDrag);
  canvas.addEventListener("pointercancel", () => {
    leftDown = null;
    panning = false;
    rightRotating = false;
    lastCanvasSphere = null;
  });
  canvas.addEventListener("lostpointercapture", () => {
    leftDown = null;
    panning = false;
    rightRotating = false;
    lastCanvasSphere = null;
  });
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("wheel", (event) => {
    if (!ready) return;
    event.preventDefault();
    zoomBy(Math.exp(-event.deltaY * 0.0012));
  }, { passive: false });

  navBall.addEventListener("pointerdown", (event) => {
    if (!ready || !navBallVisible || ![0, 2].includes(event.button)) return;
    navDragging = true;
    navAxis = navAxisFromEvent(event);
    setNavHighlight(navAxis);
    if (navAxis === "BALL") {
      const bounds = navBall.getBoundingClientRect();
      lastNavSphere = sphereFromPoint(event.clientX, event.clientY, bounds, bounds.width / 2);
    } else {
      lastNavAngle = navAngleFromEvent(event);
    }
    navBall.setPointerCapture(event.pointerId);
    navBall.focus({ preventScroll: true });
    event.preventDefault();
  });
  navBall.addEventListener("pointermove", (event) => {
    if (!navBallVisible) return;
    if (!navDragging) {
      setNavHighlight(navAxisFromEvent(event));
      return;
    }
    if (navAxis === "BALL") {
      const bounds = navBall.getBoundingClientRect();
      const sphere = sphereFromPoint(event.clientX, event.clientY, bounds, bounds.width / 2);
      targetQuaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(lastNavSphere, sphere)).normalize();
      lastNavSphere = sphere;
    } else {
      const angle = navAngleFromEvent(event);
      let delta = angle - lastNavAngle;
      delta = (delta + Math.PI) % (Math.PI * 2) - Math.PI;
      if (navAxis === "X") rotateBy(0, delta, 0);
      if (navAxis === "Y") rotateBy(delta, 0, 0);
      if (navAxis === "Z") rotateBy(0, 0, -delta);
      lastNavAngle = angle;
    }
    navDragCount += 1;
  });
  function endNavDrag(event) {
    if (!navDragging) return;
    navDragging = false;
    navAxis = null;
    if (navBall.hasPointerCapture(event.pointerId)) navBall.releasePointerCapture(event.pointerId);
  }
  navBall.addEventListener("pointerup", endNavDrag);
  navBall.addEventListener("pointercancel", endNavDrag);
  navBall.addEventListener("lostpointercapture", () => {
    navDragging = false;
    navAxis = null;
  });
  navBall.addEventListener("pointerleave", () => {
    if (!navDragging) setNavHighlight(null);
  });
  navBall.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 0.18 : 0.08;
    const actions = {
      ArrowLeft: () => rotateBy(-step, 0, 0),
      ArrowRight: () => rotateBy(step, 0, 0),
      ArrowUp: () => rotateBy(0, -step, 0),
      ArrowDown: () => rotateBy(0, step, 0),
    };
    if (!actions[event.key]) return;
    actions[event.key]();
    event.preventDefault();
  });

  navButton.addEventListener("click", () => setNavBall(!navBallVisible));
  zoomInButton.addEventListener("click", () => zoomBy(1.25));
  zoomOutButton.addEventListener("click", () => zoomBy(0.8));
  autoButton.addEventListener("click", () => setAutoRotate(!autoRotate));
  resetButton.addEventListener("click", reset);
  selectionClose?.addEventListener("click", clearSelection);
  helpButton?.addEventListener("click", () => {
    if (typeof helpDialog?.showModal === "function") helpDialog.showModal();
  });
  helpClose?.addEventListener("click", () => helpDialog?.close());

  canvas.addEventListener("keydown", (event) => {
    if (!ready) return;
    const step = event.shiftKey ? 0.18 : 0.08;
    const actions = {
      n: () => setNavBall(!navBallVisible),
      N: () => setNavBall(!navBallVisible),
      Home: reset,
      Space: () => setAutoRotate(!autoRotate),
      "+": () => zoomBy(1.2),
      "=": () => zoomBy(1.2),
      "-": () => zoomBy(0.833333),
      _: () => zoomBy(0.833333),
      ArrowLeft: () => panBy(-container.clientHeight * step, 0),
      a: () => panBy(-container.clientHeight * step, 0),
      A: () => panBy(-container.clientHeight * step, 0),
      ArrowRight: () => panBy(container.clientHeight * step, 0),
      d: () => panBy(container.clientHeight * step, 0),
      D: () => panBy(container.clientHeight * step, 0),
      ArrowUp: () => panBy(0, -container.clientHeight * step),
      w: () => panBy(0, -container.clientHeight * step),
      W: () => panBy(0, -container.clientHeight * step),
      ArrowDown: () => panBy(0, container.clientHeight * step),
      s: () => panBy(0, container.clientHeight * step),
      S: () => panBy(0, container.clientHeight * step),
      q: () => { targetPan.y += step; },
      Q: () => { targetPan.y += step; },
      e: () => { targetPan.y -= step; },
      E: () => { targetPan.y -= step; },
    };
    if (layerKeyMap[event.key]) {
      const identifier = layerKeyMap[event.key];
      const def = layerDefs.get(identifier);
      const visible = def?.kind === "annotations" ? annotationsVisible : Boolean(layers.get(identifier)?.visible);
      setLayerVisible(identifier, !visible);
    } else if (actions[event.key]) {
      actions[event.key]();
    } else {
      return;
    }
    event.preventDefault();
  });

  function resize() {
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const navSize = Math.max(72, Math.round(height * 0.26));
    navBall.style.width = `${navSize}px`;
    navBall.style.height = `${navSize}px`;
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  function renderViewport() {
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);
    if (!navBallVisible) return;
    const containerBounds = container.getBoundingClientRect();
    const navBounds = navBall.getBoundingClientRect();
    const x = navBounds.left - containerBounds.left;
    const y = containerBounds.bottom - navBounds.bottom;
    navRoot.quaternion.copy(currentQuaternion);
    renderer.setViewport(x, y, navBounds.width, navBounds.height);
    renderer.setScissor(x, y, navBounds.width, navBounds.height);
    renderer.setScissorTest(true);
    renderer.clearDepth();
    renderer.render(navScene, navCamera);
    renderer.setScissorTest(false);
  }

  let previousTime = performance.now();
  function animate(now) {
    requestAnimationFrame(animate);
    const deltaTime = Math.min((now - previousTime) / 1000, 0.05);
    previousTime = now;
    if (ready && autoRotate && !rightRotating && !navDragging) rotateBy(deltaTime * 0.45, 0, 0);
    const damping = 1 - Math.exp(-deltaTime * 12);
    currentQuaternion.slerp(targetQuaternion, damping);
    currentPan.lerp(targetPan, damping);
    turntable.quaternion.copy(currentQuaternion);
    turntable.position.copy(currentPan);
    if (Math.abs(targetFov - currentFov) > 0.001) {
      currentFov += (targetFov - currentFov) * damping;
      camera.fov = currentFov;
      camera.updateProjectionMatrix();
    }
    renderViewport();
    updateAnnotations();
  }
  requestAnimationFrame(animate);

  const api = {
    rotateBy,
    panBy,
    reset,
    applyPreset,
    setAutoRotate,
    setNavBall,
    setLayerVisible,
    setLayerOpacity,
    setZoomFactor,
    selectAnnotation: (identifier) => {
      const element = annotationElements.get(identifier);
      if (element) selectAnnotation(element.record);
    },
    recenter: () => {
      targetPan.set(0, 0, 0);
      recenterCount += 1;
    },
    getState: () => ({
      ready,
      autoRotate,
      presentationMode,
      shadowMapEnabled: renderer.shadowMap.enabled,
      groundVisible: ground.visible,
      keyLightCastShadow: keyLight.castShadow,
      cameraPosition: camera.position.toArray(),
      cameraFov: camera.fov,
      keyLightPosition: keyLight.position.toArray(),
      fillLightPosition: fillLight.position.toArray(),
      rotationMode: "quaternion-unlimited",
      objectQuaternion: turntable.quaternion.toArray(),
      objectRotation: new THREE.Euler().setFromQuaternion(turntable.quaternion, "YXZ").toArray().slice(0, 3),
      objectPan: turntable.position.toArray(),
      targetPan: targetPan.toArray(),
      zoom: BASE_FOV / camera.fov,
      navBallVisible,
      navBall3D: true,
      navBallScreenSize: navBall.getBoundingClientRect().width,
      navHighlight,
      navDragCount,
      recenterCount,
      selectionCount,
      selectedAnnotation,
      activePreset,
      activePanel,
      annotationsVisible,
      visibleAnnotationCount: [...annotationElements.values()].filter((element) => !element.button.hidden).length,
      layerKeys: { ...layerKeyMap },
      layers: Object.fromEntries([...layerDefs].map(([identifier, def]) => {
        let opacity = null;
        const root = layers.get(identifier);
        if (root) {
          root.traverse((child) => {
            if (opacity === null && child.material) {
              const material = Array.isArray(child.material) ? child.material[0] : child.material;
              opacity = material.opacity;
            }
          });
        }
        return [identifier, {
          title: def.title || identifier,
          kind: def.kind,
          visible: def.kind === "annotations" ? annotationsVisible : Boolean(root?.visible),
          opacity,
        }];
      })),
      coordinateSystem: crsLabel,
      origin: manifest?.origin || null,
      project: manifest?.project || null,
      figureGallery: figureGallery?.getState() || null,
      drawCalls: renderer.info.render.calls,
      renderedTriangles: renderer.info.render.triangles,
      renderedPoints: renderer.info.render.points,
    }),
  };
  container.__layeredViewer = api;
  loadAll().catch(showError);
  return api;
}
