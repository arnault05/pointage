# Pointage : design

Statut : approuvé le 2026-12-27.

## Intention
Savoir combien de temps je passe sur chacun de mes projets (mon app, Alowi, d'autres). Suivi personnel.

## Objectifs
- Un bouton par projet, un seul chrono à la fois : démarrer un projet arrête l'autre.
- Le chrono continue page fermée ; démarrer sur le Mac, arrêter sur le téléphone.
- Totaux par jour, par semaine (lundi) et par projet. Une session qui passe minuit est répartie sur les deux jours.
- Modifier, supprimer, ajouter une session à la main.
- Ajouter, renommer, colorer, archiver un projet sans perdre ses heures. Départ : « Mon app » et « Alowi ».
- Hors connexion : pointage gardé sur l'appareil, envoyé au retour du réseau.

## Hors périmètre
Tarifs, factures, notes, plusieurs utilisateurs.

## À éviter
Perdre des heures ; exposer des heures ou une clé dans le dépôt public.

## Approches
1. **Dépôt GitHub privé (choisi)** : tout chez GitHub, synchronisé, historisé. Une clé à coller par appareil.
2. Supabase : connexion par e-mail, mais un service de plus, avec mise en pause possible si inactif.
3. Navigateur seul : aucun compte, mais ni synchro ni sauvegarde.

## Architecture
- Dépôt public : le site (HTML/CSS/JS sans framework ni build), servi par GitHub Pages.
- Dépôt privé : `pointage.json`, lu et écrit par l'API « contents » de GitHub.
- Clé : jeton GitHub limité à ce seul dépôt (Contents, lecture et écriture), créé et collé par l'utilisateur, gardé dans le navigateur de l'appareil.
- Conflits entre appareils : fusion par élément, la modification la plus récente gagne ; les suppressions laissent une trace pour ne pas réapparaître.
