# Réservation des sujets de TP d’intelligence artificielle

Application de réservation destinée à des groupes d’étudiants, avec Supabase comme base de données et service d’authentification.

## Installation Supabase

1. Créez un projet Supabase et conservez son URL ainsi que sa clé publique `anon`.
2. Dans **Database → Extensions**, activez `pgcrypto`, `unaccent` et `pg_cron`.
3. Dans l’éditeur SQL, exécutez les scripts dans cet ordre :
   `supabase/01_schema.sql`, `supabase/02_fonctions.sql`, `supabase/03_securite.sql`,
   `supabase/04_cron.sql`, `supabase/05_seed.sql`, `supabase/06_confirmation.sql`,
   `supabase/07_synthese.sql`, `supabase/08_admin.sql`, `supabase/09_roles_admin.sql`,
   `supabase/10_activation_admin.sql`, `supabase/11_invitation_admin.sql`, `supabase/12_activation_lien.sql`, `supabase/13_numero_groupe_libre.sql` et `supabase/14_taille_groupes.sql`.
   Si le projet Supabase est déjà installé, exécutez uniquement `supabase/14_taille_groupes.sql` pour appliquer cette évolution ; ne réexécutez pas le schéma ni les scripts d'initialisation.
4. Activez Realtime pour les tables nécessaires depuis **Database → Publications**. La publication doit inclure `sujets`, `groupes`, `etudiants`, `reservations` et `demandes_changement`.
5. Désactivez les inscriptions publiques dans **Authentication → Settings**.
6. Dans **Authentication → Users**, créez et confirmez les deux comptes sans mot de passe : `prof.mamba@groupes-ia.invalid` (Prof Mamba) et `phriphrii@groupes-ia.invalid` (Phriphrii). Aucun email personnel n'est requis. Après vérification des identifiants des comptes, attribuez leurs rôles :

   ```sql
   insert into public.admins (user_id, nom, role, activation_par_lien) values
     ('UUID_DU_PROFESSEUR', 'Prof Mamba', 'professeur', true),
     ('UUID_DU_DEVELOPPEUR', 'Phriphrii', 'developpeur', true);
   ```

   La base n'autorise qu'un compte par rôle. Après la mise en ligne, configurez les deux mots de passe comme indiqué dans la section Espace professeur. L'accès administratif reste bloqué tant que le mot de passe n'est pas activé. Ce dispositif vérifie les hachages bcrypt de Supabase ; il refuse les autres formats. Les deux rôles peuvent gérer les groupes et sujets ; seul le développeur voit l'onglet technique.
7. Configurez l’URL Supabase et la clé publique dans `js/config.js`. N’ajoutez jamais de clé `service_role` au frontend.

`pg_cron` peut ne pas être disponible selon l’offre ou la région Supabase. Si le job toutes les 15 secondes n’est pas accepté par la version installée, remplacez son calendrier par `* * * * *` dans `supabase/04_cron.sql`. L’expiration paresseuse par RPC reste nécessaire et indépendante du cron.

## Sessions étudiantes

Pendant l'inscription, les étudiants choisissent s'ils s'inscrivent seuls, à deux ou à trois, puis renseignent uniquement les participants concernés. La session du groupe est conservée dans `localStorage` sur l'appareil d'origine. Elle est supprimée du navigateur une fois la synthèse confirmée affichée. La synthèse contient le numéro, le sujet et les noms des participants ; une inscription individuelle est libellée « Étudiant » plutôt que « Groupe ». Le numéro est attribué à la création et affiché sur au moins trois chiffres (001, 002, etc.). Il n'y a pas de consultation ultérieure ni de récupération inter-appareils. En cas de problème, l'étudiant contacte le professeur. Les noms complets normalisés et les emails restent uniques en base ; les éléments d'un nom peuvent être partagés par plusieurs étudiants. Le téléphone de l'étudiant seul ou du chef est obligatoire ; plusieurs chefs peuvent utiliser le même numéro.

L’identifiant interne du groupe reste utilisé avec le jeton pour authentifier la session, mais aucun code d’inscription n’est affiché à l’étudiant. Le professeur recherche le groupe par ses membres ; la dissolution d’un groupe libère son sujet.

## Espace étudiant

L’espace étudiant est disponible dans `index.html`. Les paramètres publics du projet sont renseignés dans `js/config.js` ; la clé `anon` est destinée à être publiée dans le navigateur et ne doit jamais être remplacée par une clé `service_role`. Le client Supabase 2.120.0 est fourni localement dans `js/vendor/`, avec les licences de ses dépendances. La version est verrouillée dans `package-lock.json`. Surveillez les mises à jour de sécurité et testez-les avant de remplacer la distribution locale et ses licences ; l'application n'a plus besoin de jsDelivr.

Un clic sur un sujet disponible ouvre une fenêtre permettant de confirmer la réservation ou de changer de sujet. Tant que le groupe n'a pas confirmé, un rappel reste visible et le navigateur peut avertir avant de quitter ; l'avertissement dépend du navigateur et ne garantit pas que la page reste ouverte. Le groupe reste alors enregistré sans sujet. Le sujet reste disponible jusqu'à la confirmation : le premier groupe qui confirme l'obtient ; les autres doivent choisir un autre sujet. Il n'y a pas de compte à rebours. La liste est synchronisée en direct ; en cas de perte de connexion, elle est rechargée à la reconnexion.

Dans l'ancien parcours, le choix affiché avant confirmation n'était conservé que dans la page : s'il n'a pas été enregistré en base, il ne peut pas être retrouvé automatiquement.

La recherche par nom ou sujet, le tri et les exports sont réservés à l'espace professeur ; les noms des autres groupes ne sont pas publics.

L'abonnement aux changements de sujets ne fonctionne que pendant une session d'inscription active. En cas d'indisponibilité du temps réel, un avertissement reste affiché et un rafraîchissement espacé reprend la vérification. La confirmation en base reste atomique.

Les sujets sont affichés par titre uniquement, sans description. La colonne `description` existante reste en base pour compatibilité, mais ne fait pas partie de l'interface. La liste initiale comprend les 150 sujets du PDF fourni.

Pour tester localement, servez la racine du dossier avec un serveur HTTP statique (les modules ES ne fonctionnent pas directement depuis une URL `file://`). Cette utilisation ne nécessite pas de build.

## Espace professeur

Ouvrez le lien d'administration communiqué au professeur et connectez-vous avec le nom d'utilisateur et le mot de passe du compte autorisé. Ce lien difficile à deviner ne remplace pas l'authentification. Supabase Auth utilise en interne l'adresse technique décrite ci-dessus, invisible sur le formulaire.

Pour la première configuration après la mise en ligne, exécutez `npm run config-admin` dans un terminal sur l'ordinateur du responsable, où la commande Supabase est déjà installée et connectée avec les droits sur le projet. La commande demande le mot de passe de chaque compte (saisie masquée, 6 caractères minimum), puis les enregistre. Aucun lien ni clé n'est affiché. Transmettez le mot de passe initial du professeur par un canal privé.

Chaque administrateur peut ensuite changer son propre mot de passe dans l'espace de gestion, en fournissant le mot de passe actuel. Les mots de passe doivent contenir au moins 12 caractères et 72 octets maximum. Comme l'adresse technique n'est pas une boîte mail, une réinitialisation après perte nécessite l'intervention d'un administrateur du projet.

L'espace permet de rechercher et trier les groupes, modifier les membres, les déplacer, désigner un chef, attribuer ou libérer un sujet et dissoudre un groupe. Les sujets peuvent être ajoutés, modifiés ou supprimés lorsqu'ils ne sont pas attribués. Les suppressions et libérations demandent une confirmation dans la page.

Les exports Excel (.xlsx) des groupes et des étudiants sont rechargés avant téléchargement. Les noms y sont uniformisés en majuscules, sans supprimer les accents. Les fichiers contiennent des coordonnées et doivent donc être conservés et partagés avec précaution.

La vue développeur affiche l'état de lecture des données et de Realtime, une estimation du nombre d'onglets étudiants connectés et jusqu'à 20 erreurs de la session courante, conservées uniquement dans la page. La présence est répartie sur 16 canaux et différée jusqu'à 20 secondes pour limiter les pics. Elle ne contient pas de nom ni de coordonnées ; ses canaux publics ne constituent pas une mesure infalsifiable ni privée. Chaque onglet est compté séparément et une déconnexion peut prendre du temps à apparaître.

L'offre Supabase Free limite notamment les connexions Realtime et le débit des messages : consultez les [limites actuelles](https://supabase.com/docs/guides/realtime/limits) et surveillez l'utilisation avant l'ouverture. Un essai sans écriture a simulé 75 visiteurs dans un navigateur, arrivant sur 60 secondes : 75 présences et 25 abonnements et lectures de sujets ont réussi. Un précédent démarrage rapide a provoqué des délais d'abonnement. Ces essais ne couvrent pas les confirmations simultanées et ne garantissent pas la capacité en production. Les inscriptions Auth publiques sont désactivées, mais les RPC étudiantes restent publiques et ne sont pas protégées par CAPTCHA : elles restent exposées aux inscriptions automatisées et aux abus.

## Déploiement

Le site est statique. Sur Netlify, `netlify.toml` exécute `npm run build` et publie le dossier `dist/`, qui contient uniquement `index.html`, la page d'administration, `css/` et `js/`. Les scripts SQL, tests et documents internes ne doivent pas être publiés. Après le déploiement, vérifiez que ces fichiers ne sont pas accessibles publiquement.

Pour préparer ce dossier localement, exécutez `npm run build` depuis la racine du projet. La commande refuse d'écraser un dossier `dist/` existant : vérifiez son contenu avant de le supprimer si vous souhaitez reconstruire le site. Pour un autre hébergeur, publiez ce même dossier.

## Scripts de base

- `supabase/01_schema.sql` : tables, contraintes, index et triggers.
- `supabase/02_fonctions.sql` : fonctions RPC métier.
- `supabase/03_securite.sql` : RLS et privilèges.
- `supabase/04_cron.sql` : expiration périodique des réservations temporaires.
- `supabase/05_seed.sql` : les 150 sujets initiaux.
- `supabase/06_confirmation.sql` : confirmation atomique sans réservation temporaire et retrait des anciens droits RPC.
- `supabase/07_synthese.sql` : fonction d'état du groupe sans téléphone en clair.
- `supabase/08_admin.sql` : validations des opérations professeur.
- `supabase/09_roles_admin.sql` : un rôle professeur, un rôle développeur et accès au rôle courant.
- `supabase/10_activation_admin.sql` : remplacement obligatoire du mot de passe temporaire avant les droits de gestion.
- `supabase/11_invitation_admin.sql` : activation des comptes sans mot de passe initial.
- `supabase/12_activation_lien.sql` : activation par lien même si Auth a généré un mot de passe interne.
- `supabase/13_numero_groupe_libre.sql` : le numéro d'un groupe dissous est réattribué au plus petit numéro libre.
- `supabase/14_taille_groupes.sql` : autorise les inscriptions et réservations individuelles ou en équipes de deux ou trois, sans modifier les données existantes.
