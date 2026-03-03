const cle_fda = "qBBLNh1vGCD0aQngFz4f03q9qjm6egh7V6hanXB6";
const cle_traduction = "f5c7182a9f8f4d6aadeaf2461ef3cf87";

// ─── BASE DE DONNÉES INDEXEDDB ───────────────────────────────────────────────

const DB_NAME = "assistantSanteDB";
const DB_VERSION = 1;
const STORE_NAME = "resultats";

function ouvrirDB() {
    return new Promise((resolve, reject) => {
        const requete = indexedDB.open(DB_NAME, DB_VERSION);

        requete.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: "symptome" });
                store.createIndex("date", "date", { unique: false });
            }
        };

        requete.onsuccess = (e) => resolve(e.target.result);
        requete.onerror = (e) => reject(e.target.error);
    });
}

async function sauvegarderResultat(symptome, donnees) {
    const db = await ouvrirDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        store.put({
            symptome: symptome.toLowerCase().trim(),
            donnees,
            date: new Date().toISOString()
        });
        tx.oncomplete = () => resolve();
        tx.onerror = (e) => reject(e.target.error);
    });
}

async function chargerResultatCache(symptome) {
    const db = await ouvrirDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const requete = store.get(symptome.toLowerCase().trim());
        requete.onsuccess = (e) => resolve(e.target.result || null);
        requete.onerror = (e) => reject(e.target.error);
    });
}

// ─── TRADUCTION ──────────────────────────────────────────────────────────────

async function traduireTexte(texte, langueSource, langueCible) {
    if (!texte) return "";
    const texteCourt = texte.slice(0, 500);
    try {
        const reponseFlexi = await fetch("https://api.flexitranslation.com/v1/translate", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${cle_traduction}`
            },
            body: JSON.stringify({ q: texteCourt, source: langueSource, target: langueCible })
        });
        const donneesFlexi = await reponseFlexi.json();
        return donneesFlexi.translatedText || texteCourt;
    } catch (erreur) {
        try {
            const reponseSecours = await fetch(`https://lingva.ml/api/v1/${langueSource}/${langueCible}/${encodeURIComponent(texteCourt)}`);
            const donneesSecours = await reponseSecours.json();
            return donneesSecours.translation || texteCourt;
        } catch {
            return texteCourt;
        }
    }
}

// ─── AFFICHAGE DES RÉSULTATS ─────────────────────────────────────────────────

function afficherDonnees(donnees, depuisCache = false) {
    const zone = document.getElementById('resultats');
    const badgeCache = depuisCache
        ? `<div class="badge-cache">📦 Résultat depuis le cache local</div>`
        : "";

    zone.innerHTML = `
        ${badgeCache}
        <div class="med-card">
            <h2>💊 ${donnees.nomFr}</h2>
            <p><strong>Usage & Posologie :</strong> ${donnees.usageFr}...</p>
            <div class="contre-indications">
                <strong>🚫 Contre-indications :</strong>
                <p>${donnees.contreIndicationsFr}...</p>
            </div>
        </div>
        <div class="conseils-generaux">
            <h4>🌿 Conseils Généraux</h4>
            <ul>
                <li>Hydratation régulière et repos conseillés.</li>
                <li>Vérifiez toujours la posologie exacte sur la notice papier.</li>
                <li>En cas de doute, demandez l'avis d'un professionnel de santé.</li>
            </ul>
        </div>`;
}

// ─── ANALYSE PRINCIPALE ───────────────────────────────────────────────────────

async function analyserSante() {
    const symptomeSaisi = document.getElementById('symptomsInput').value.trim();
    const zone = document.getElementById('resultats');
    const loader = document.getElementById('loader');

    if (!symptomeSaisi) {
        return alert("Veuillez remplir tous les champs !");
    }

    if (loader) loader.style.display = "block";
    zone.style.display = "none";
    zone.innerHTML = "";

    // 1. Vérifier le cache d'abord
    const cache = await chargerResultatCache(symptomeSaisi);

    try {
        // 2. Essayer l'API en ligne
        const symptomeEnAnglais = await traduireTexte(symptomeSaisi, "fr", "en");
        const urlFDA = `https://api.fda.gov/drug/label.json?api_key=${cle_fda}&search=indications_and_usage:"${symptomeEnAnglais}"+AND+openfda.brand_name:*&limit=1`;
        const reponseFDA = await fetch(urlFDA);
        const donneesFDA = await reponseFDA.json();

        if (donneesFDA.results && donneesFDA.results.length > 0) {
            const medicament = donneesFDA.results[0];
            const nomAnglais = medicament.openfda?.brand_name?.[0] || medicament.openfda?.generic_name?.[0] || "Inconnu";
            const usageAnglais = medicament.dosage_and_administration?.[0] || medicament.indications_and_usage?.[0] || "Information non disponible.";
            const contreIndicationsAnglais = medicament.contraindications?.[0] || medicament.warnings?.[0] || "Aucune contre-indication listée.";

            const [nomFr, usageFr, contreIndicationsFr] = await Promise.all([
                traduireTexte(nomAnglais, "en", "fr"),
                traduireTexte(usageAnglais, "en", "fr"),
                traduireTexte(contreIndicationsAnglais, "en", "fr")
            ]);

            const donnees = { nomFr, usageFr, contreIndicationsFr };

            // 3. Sauvegarder dans le cache pour usage hors ligne
            await sauvegarderResultat(symptomeSaisi, donnees);

            zone.style.display = "block";
            afficherDonnees(donnees, false);
        } else {
            zone.style.display = "block";
            if (cache) {
                afficherDonnees(cache.donnees, true);
            } else {
                zone.innerHTML = "❌ Aucun médicament trouvé pour ce symptôme.";
            }
        }
    } catch (erreurServeur) {
        zone.style.display = "block";
        if (cache) {
            afficherDonnees(cache.donnees, true);
        } else {
            zone.innerHTML = `
                <div class="erreur-offline">
                    📡 <strong>Hors ligne</strong> – Aucun résultat en cache pour "<em>${symptomeSaisi}</em>".
                    <br>Connectez-vous pour effectuer votre recherche.
                </div>`;
        }
    } finally {
        if (loader) loader.style.display = "none";
    }
}