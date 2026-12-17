let config = window.APP_CONFIG ?? {};
if (!config.supabaseUrl || !config.supabaseAnonKey) {
  const savedConfig = localStorage.getItem("APP_CONFIG");
  if (savedConfig) config = JSON.parse(savedConfig);
}
const screens = {
  setup: document.querySelector("#setup-screen"),
  auth: document.querySelector("#auth-screen"),
  app: document.querySelector("#app-screen"),
};
const authMessage = document.querySelector("#auth-message");
const scanMessage = document.querySelector("#scan-message");
const video = document.querySelector("#camera-video");
const barcodeInput = document.querySelector("#barcode-input");
let supabase;
let cameraStream;
let detector;
let reading = false;

function showScreen(name) {
  for (const [key, element] of Object.entries(screens)) element.classList.toggle("hidden", key !== name);
  document.querySelector("#sign-out").classList.toggle("hidden", name !== "app");
}

function setMessage(element, text, isError = false) {
  element.textContent = text;
  element.classList.toggle("error", isError);
}

function reportError(element, error) {
  console.error(error);
  setMessage(element, error.message || "Une erreur est survenue.", true);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function csvCell(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

function downloadCsv(filename, rows) {
  const content = rows.map((row) => row.map(csvCell).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

async function loadData() {
  const [{ data: products, error: productError }, { data: scans, error: scanError, count }, { error: countError }] =
    await Promise.all([
      supabase.from("products").select("barcode, brand, units_per_carton").order("brand"),
      supabase.from("scans").select("barcode, brand, units_per_carton, scanned_by, scanned_at").order("scanned_at", { ascending: false }).limit(50),
      supabase.from("scans").select("*", { count: "exact", head: true }),
    ]);
  if (productError) throw productError;
  if (scanError) throw scanError;
  if (countError) throw countError;

  document.querySelector("#catalog-rows").innerHTML = products.length
    ? products.map((product) => `<tr><td>${escapeHtml(product.barcode)}</td><td>${escapeHtml(product.brand)}</td><td>${product.units_per_carton}</td></tr>`).join("")
    : '<tr><td colspan="3" class="empty">Aucune référence. Ajoute-en une ou importe ton fichier CSV.</td></tr>';
  document.querySelector("#history-rows").innerHTML = scans.length
    ? scans.map((scan) => `<tr><td>${new Date(scan.scanned_at).toLocaleString("fr-FR")}</td><td>${escapeHtml(scan.barcode)}</td><td>${escapeHtml(scan.brand)}</td><td>${scan.units_per_carton}</td></tr>`).join("")
    : '<tr><td colspan="4" class="empty">Aucun scan pour le moment.</td></tr>';
  document.querySelector("#scan-count").textContent = count ?? 0;
}

async function addProduct(barcode, brand, quantity) {
  const { data, error } = await supabase.from("products").upsert(
    { barcode, brand, units_per_carton: quantity },
    { onConflict: "barcode" },
  ).select("id, barcode, brand, units_per_carton").single();
  if (error) throw error;
  return data;
}

async function scanBarcode(rawBarcode) {
  const barcode = rawBarcode.trim();
  if (!barcode) return;
  setMessage(scanMessage, "Recherche de la référence…");

  const { data: product, error } = await supabase.from("products")
    .select("id, barcode, brand, units_per_carton")
    .eq("barcode", barcode)
    .maybeSingle();
  if (error) throw error;

  let matchedProduct = product;
  if (!matchedProduct) {
    const brand = window.prompt(`Code ${barcode} inconnu. Saisis la marque :`);
    if (!brand?.trim()) {
      setMessage(scanMessage, "Scan annulé : la référence n’est pas dans le catalogue.", true);
      return;
    }
    const quantityText = window.prompt("Combien de flacons contient un carton de cette référence ?");
    const quantity = Number(quantityText);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      setMessage(scanMessage, "Quantité invalide : le scan n’a pas été enregistré.", true);
      return;
    }
    matchedProduct = await addProduct(barcode, brand.trim(), quantity);
  }

  const { error: insertError } = await supabase.from("scans").insert({
    product_id: matchedProduct.id,
    barcode: matchedProduct.barcode,
    brand: matchedProduct.brand,
    units_per_carton: matchedProduct.units_per_carton,
    scanned_by: (await supabase.auth.getUser()).data.user?.email ?? "Utilisateur",
  });
  if (insertError) throw insertError;

  setMessage(scanMessage, `Enregistré : ${matchedProduct.brand} · ${matchedProduct.units_per_carton} flacons par carton.`);
  barcodeInput.value = "";
  await loadData();
}

function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) throw new Error("Le CSV ne contient aucune ligne de référence.");
  const delimiter = lines[0].includes(";") ? ";" : ",";
  const parseLine = (line) => {
    const cells = [];
    let value = "";
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (char === '"' && quoted && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (char === '"') {
        quoted = !quoted;
      } else if (char === delimiter && !quoted) {
        cells.push(value.trim());
        value = "";
      } else {
        value += char;
      }
    }
    cells.push(value.trim());
    return cells;
  };
  const headers = parseLine(lines[0]).map((header) => header.toLowerCase().replace(/[\s-]/g, "_"));
  const findHeader = (...names) => headers.findIndex((header) => names.includes(header));
  const barcodeIndex = findHeader("code_barres", "codebarres", "barcode", "ean", "code");
  const brandIndex = findHeader("marque", "brand");
  const quantityIndex = findHeader("quantite", "quantity", "flacons", "units_per_carton");
  if ([barcodeIndex, brandIndex, quantityIndex].some((index) => index < 0)) {
    throw new Error("Colonnes attendues : code_barres, marque, quantite (ou barcode, brand, quantity).");
  }
  return lines.slice(1).map((line) => {
    const cells = parseLine(line);
    const quantity = Number(cells[quantityIndex]);
    if (!cells[barcodeIndex] || !cells[brandIndex] || !Number.isInteger(quantity) || quantity <= 0) {
      throw new Error(`Ligne CSV invalide : ${line}`);
    }
    return { barcode: cells[barcodeIndex], brand: cells[brandIndex], units_per_carton: quantity };
  });
}

async function beginCamera() {
  if (!("BarcodeDetector" in window)) {
    setMessage(scanMessage, "La lecture caméra n’est pas prise en charge par ce navigateur. Utilise un lecteur USB ou saisis le code.", true);
    return;
  }
  try {
    const preferredFormats = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "itf", "qr_code"];
    const supportedFormats = await window.BarcodeDetector.getSupportedFormats?.();
    const formats = supportedFormats
      ? preferredFormats.filter((format) => supportedFormats.includes(format))
      : preferredFormats;
    if (!formats.length) throw new Error("Aucun format de code-barres compatible avec ce navigateur.");
    detector = new window.BarcodeDetector({ formats });
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    video.srcObject = cameraStream;
    video.classList.remove("hidden");
    await video.play();
    document.querySelector("#start-camera").textContent = "Caméra ouverte — viser le code";
    reading = true;
    requestAnimationFrame(readFrame);
  } catch (error) {
    stopCamera();
    reportError(scanMessage, error);
  }
}

async function readFrame() {
  if (!reading) return;
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    try {
      const detections = await detector.detect(video);
      if (detections.length) {
        reading = false;
        const code = detections[0].rawValue;
        stopCamera();
        await scanBarcode(code);
        return;
      }
    } catch (error) {
      stopCamera();
      reportError(scanMessage, error);
      return;
    }
  }
  if (reading) requestAnimationFrame(readFrame);
}

function stopCamera() {
  reading = false;
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = undefined;
  video.srcObject = null;
  video.classList.add("hidden");
  document.querySelector("#start-camera").textContent = "Ouvrir la caméra";
}

async function enterApp() {
  showScreen("app");
  setMessage(scanMessage, "");
  try {
    await loadData();
  } catch (error) {
    reportError(scanMessage, error);
  }
}

if (!config.supabaseUrl || !config.supabaseAnonKey) {
  showScreen("setup");
  document.querySelector("#setup-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const supabaseUrl = document.querySelector("#supabase-url").value.trim();
    const supabaseAnonKey = document.querySelector("#supabase-key").value.trim();
    try {
      if (new URL(supabaseUrl).protocol !== "https:") throw new Error("L’URL Supabase doit commencer par https://.");
      if (!supabaseAnonKey) throw new Error("Saisis la clé publique anon/publishable.");
      localStorage.setItem("APP_CONFIG", JSON.stringify({ supabaseUrl, supabaseAnonKey }));
      window.location.reload();
    } catch (error) {
      setMessage(document.querySelector("#setup-message"), error.message, true);
    }
  });
} else {
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
  supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);

  document.querySelector("#auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const { error } = await supabase.auth.signInWithPassword({
      email: form.get("email"),
      password: form.get("password"),
    });
    if (error) reportError(authMessage, error);
  });

  supabase.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => {
      if (session) void enterApp();
      else {
        stopCamera();
        showScreen("auth");
      }
    }, 0);
  });

  document.querySelector("#sign-out").addEventListener("click", async () => {
    const { error } = await supabase.auth.signOut();
    if (error) reportError(scanMessage, error);
  });

  document.querySelector("#scan-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await scanBarcode(barcodeInput.value);
    } catch (error) {
      reportError(scanMessage, error);
    }
  });

  document.querySelector("#start-camera").addEventListener("click", beginCamera);

  document.querySelector("#product-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await addProduct(String(form.get("barcode")).trim(), String(form.get("brand")).trim(), Number(form.get("quantity")));
      event.currentTarget.reset();
      setMessage(scanMessage, "Référence ajoutée au catalogue.");
      await loadData();
    } catch (error) {
      reportError(scanMessage, error);
    }
  });

  document.querySelector("#catalog-file").addEventListener("change", async (event) => {
    const [file] = event.currentTarget.files;
    if (!file) return;
    try {
      const rows = parseCsv(await file.text());
      const { error } = await supabase.from("products").upsert(rows, { onConflict: "barcode" });
      if (error) throw error;
      setMessage(scanMessage, `${rows.length} référence(s) importée(s).`);
      await loadData();
    } catch (error) {
      reportError(scanMessage, error);
    } finally {
      event.currentTarget.value = "";
    }
  });

  document.querySelector("#export-scans").addEventListener("click", () => {
    void (async () => {
      try {
        const scans = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase.from("scans")
            .select("barcode, brand, units_per_carton, scanned_by, scanned_at")
            .order("scanned_at", { ascending: false })
            .range(from, from + 999);
          if (error) throw error;
          scans.push(...data);
          if (data.length < 1000) break;
        }
        downloadCsv("historique-scans-parfum.csv", [
          ["date_heure", "code_barres", "marque", "flacons_par_carton", "scanne_par"],
          ...scans.map((scan) => [new Date(scan.scanned_at).toLocaleString("fr-FR"), scan.barcode, scan.brand, scan.units_per_carton, scan.scanned_by]),
        ]);
      } catch (error) {
        reportError(scanMessage, error);
      }
    })();
  });
}
