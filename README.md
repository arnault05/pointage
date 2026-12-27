# Pointage

Un site pour pointer ses heures de travail par projet, sur ordinateur et téléphone.

- Un chrono à la fois : démarrer un projet arrête celui en cours.
- Totaux par jour, par semaine et par projet.
- Sessions modifiables, y compris un chrono oublié.
- Fonctionne hors connexion, puis se synchronise.

## Où sont les heures ?

Pas ici. Ce dépôt ne contient que le site. Les heures sont dans un fichier `pointage.json`, dans un **second dépôt, privé**. Le site refuse d'enregistrer dans un dépôt public.

## Connecter un appareil

1. Créer un dépôt privé, par exemple `pointage-donnees`.
2. Créer une [clé GitHub](https://github.com/settings/personal-access-tokens/new) : « Only select repositories » avec ce seul dépôt, puis la permission « Contents : Read and write ».
3. Dans le site, « Connecter GitHub » : saisir le dépôt et la clé.

À refaire une fois par appareil. La clé est gardée dans le navigateur : ne pas la saisir sur un appareil partagé. Quand elle expire, le site le signale et les heures restent sur l'appareil en attendant.

Les pages d'un même compte (`compte.github.io/...`) partagent le stockage du navigateur : n'y publier que du code de confiance.

## Développement

Aucune dépendance ni étape de build.

```bash
npm test
npm start
```

Le site est alors sur http://localhost:4173.
