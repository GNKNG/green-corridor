export function mountFigureGallery(container, options) {
  const url = options?.url;
  const version = options?.version || "";
  const panel = container.querySelector(".layered-viewer__figures");
  const close = container.querySelector('[data-action="figures-close"]');
  const maximizeButton = container.querySelector('[data-action="figures-maximize"]');
  const previousButton = container.querySelector('[data-action="figures-prev"]');
  const nextButton = container.querySelector('[data-action="figures-next"]');
  const galleryGrid = document.querySelector(".layer-panel__gallery-grid");
  const galleryCount = document.querySelector("[data-gallery-count]");
  const image = container.querySelector(".layered-viewer__figure-image");
  const title = container.querySelector(".layered-viewer__figure-title");
  const note = container.querySelector(".layered-viewer__figure-note");
  if (!panel || !url || !image || !title || !note) return null;

  let records = [];
  let selectedId = null;
  let open = false;
  let maximized = false;
  let loaded = false;

  function assetUrl(path) {
    const base = new URL(url, window.location.href);
    return new URL(path, base).toString() + (version ? `?v=${version}` : "");
  }

  function applyImage(record) {
    image.alt = record.title;
    image.hidden = true;
    image.src = assetUrl(record.image);
    const decoded = typeof image.decode === "function" ? image.decode() : Promise.resolve();
    decoded
      .then(() => { image.hidden = false; })
      .catch((error) => {
        image.hidden = true;
        note.textContent = `Unable to display this figure: ${error.message}`;
        console.error(error);
      });
  }

  function select(identifier) {
    const record = records.find((item) => item.id === identifier);
    if (!record) return;
    selectedId = record.id;
    title.textContent = record.title;
    note.textContent = record.note || "";
    applyImage(record);
    for (const card of document.querySelectorAll(".layer-panel__gallery-card")) {
      const selected = card.dataset.figure === record.id;
      card.classList.toggle("is-selected", selected);
      card.setAttribute("aria-pressed", String(selected));
    }
  }

  function step(direction) {
    if (records.length === 0 || !selectedId) return;
    const current = records.findIndex((item) => item.id === selectedId);
    const next = (current + direction + records.length) % records.length;
    select(records[next].id);
  }

  function setMaximized(value) {
    maximized = Boolean(value);
    panel.classList.toggle("is-maximized", maximized);
    maximizeButton?.setAttribute("aria-pressed", String(maximized));
    if (maximizeButton) maximizeButton.textContent = maximized ? "Restore" : "Maximize";
  }

  function setOpen(value) {
    if (!loaded) return;
    open = Boolean(value);
    panel.hidden = !open;
    if (open) close?.focus({ preventScroll: true });
  }

  function createCard(record) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "layer-panel__gallery-card";
    card.dataset.figure = record.id;
    card.setAttribute("aria-label", `Open ${record.title}`);
    card.setAttribute("aria-pressed", "false");
    const preview = document.createElement("img");
    preview.src = assetUrl(record.image);
    preview.alt = "";
    preview.loading = "lazy";
    preview.decoding = "async";
    const caption = document.createElement("span");
    caption.textContent = record.title;
    if (record.note) {
      const detail = document.createElement("small");
      detail.textContent = record.note;
      caption.append(detail);
    }
    card.append(preview, caption);
    card.addEventListener("click", () => {
      select(record.id);
      setOpen(true);
    });
    return card;
  }

  async function load() {
    const target = url + (version ? `?v=${version}` : "");
    const response = await fetch(target);
    if (!response.ok) throw new Error(`Figure gallery HTTP ${response.status}`);
    records = await response.json();
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error("Figure gallery contains no items");
    }
    if (galleryGrid) {
      galleryGrid.replaceChildren();
      for (const record of records) galleryGrid.append(createCard(record));
    }
    if (galleryCount) galleryCount.textContent = String(records.length);
    loaded = true;
    select(records[0].id);
  }

  maximizeButton?.addEventListener("click", () => setMaximized(!maximized));
  previousButton?.addEventListener("click", () => step(-1));
  nextButton?.addEventListener("click", () => step(1));
  close?.addEventListener("click", () => setOpen(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && open) setOpen(false);
  });
  load().catch((error) => {
    title.textContent = "Figure gallery unavailable";
    note.textContent = error.message;
    console.error(error);
  });

  return {
    setOpen,
    setMaximized,
    select,
    getState: () => ({ open, loaded, maximized, selectedId, count: records.length }),
  };
}
