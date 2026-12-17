# Stock Parfum

Application web adaptée au téléphone pour scanner des cartons, retrouver leur marque et le nombre de flacons, et conserver chaque lecture dans un historique partagé.

## Mettre en place la base de données

1. Crée un projet gratuit sur [Supabase](https://supabase.com/dashboard). Le projet et les données restent dans ton compte.
2. Dans **SQL Editor**, colle et exécute [`supabase/schema.sql`](./supabase/schema.sql). Cela crée le catalogue et l’historique, avec des règles qui réservent les données aux utilisateurs connectés.
3. Dans **Authentication → Users**, crée un utilisateur et un mot de passe. Dans **Authentication → Settings**, désactive les inscriptions publiques. Pour partager les données, utilise ce même compte sur les appareils de ton père.
4. Dans **Project Settings → API**, copie le **Project URL** et la clé **anon / publishable** (jamais la clé `service_role`). Colle-les dans `config.js` :

   ```js
   window.APP_CONFIG = {
     supabaseUrl: "https://TON-PROJET.supabase.co",
     supabaseAnonKey: "TA-CLE-PUBLIQUE",
   };
   ```

   Le lien du projet/base de données se trouve dans le tableau de bord Supabase. Le Project URL à copier dans la configuration est également affiché dans **Project Settings → API**.

## Lancer l’application

Depuis ce dossier, lance un petit serveur web :

```sh
python3 -m http.server 8000
```

Ouvre ensuite `http://localhost:8000` sur l’ordinateur. Pour un téléphone, héberge le contenu du dépôt sur un service web en HTTPS (par exemple Netlify) puis ouvre son URL. La caméra requiert HTTPS, sauf sur `localhost`.

### Publication GitHub Pages

Le workflow du dépôt publie automatiquement les fichiers de l’application à chaque mise à jour de `main`. Dans **Settings → Pages**, choisis **GitHub Actions** comme source de publication. Après le premier déploiement, l’application sera disponible à l’adresse `https://danperez07-afk.github.io/parfum-cartons-scanner/`.

Connecte-toi avec l’utilisateur créé dans Supabase. Le bouton **Importer CSV** accepte les colonnes `code_barres;marque;quantite` ou `barcode,brand,quantity`. Chaque ligne représente un type de carton et son nombre de flacons. Les références peuvent aussi être ajoutées une par une dans l’application.

**Lecture des codes :** la caméra fonctionne dans les navigateurs qui prennent en charge `BarcodeDetector` (par exemple Chrome sur Android). Si ce n’est pas disponible, utilise un lecteur USB/Bluetooth qui saisit le code comme un clavier, ou le champ de saisie manuel.

L’application n’embarque que la clé publique Supabase ; les politiques RLS du schéma exigent une session authentifiée. Ne mets jamais une clé `service_role` dans `config.js`.
