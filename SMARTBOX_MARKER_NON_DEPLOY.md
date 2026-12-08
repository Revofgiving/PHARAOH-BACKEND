# PHARAOH / ROG - integrazione marker, candidato locale NON DEPLOY

## Base e perimetro
- ROG review `243ea571ae606401f5d27665b8107337cb3c4d1b`, overlay cumulativo STEP65 gia collaudato sul Mac.
- PHARAOH review `80e0298e2f989822c05895a45156c5378da14f34`.
- Frontend Pinata PHARAOH del 4 novembre: 192 file (247 elementi con directory). Manifest base/candidato: un solo file JavaScript modificato; tutti gli altri file identici. Non equivale a una build Next.js riproducibile dai TypeScript originali.
- URANUS (cartelle URANUS e FRONTEND originali STEP65) invariato. Nessun aggiornamento GitHub, Coolify, Pinata, ENS, DB live o smart contract.

## Comportamento implementato nel candidato
1. Nuovo acquisto PHARAOH: protocollo `PHARAOH_SMARTBOX_TAGGED_V1`, richiesto al frontend e dal backend ROG; flag ROG `PHARAOH_SMARTBOX_MARKER_ENABLED` (default off) oltre ai flag precedenti. Nessuna abilitazione automatica in produzione.
2. Migrazione ROG additiva `gift_intents.payment_protocol`, NULL per tutte le righe preesistenti. Nessun backfill, nessuna cancellazione. Il piano e costruito dal backend ROG sul record durevole; PHARAOH e frontend lo ricostruiscono e confrontano indipendentemente prima di aprire il wallet.
3. I marker `PHRSBX1` per i due passaggi ROG sono derivati da giftId, wallet, contratto, fase, calldata e, nella registrazione, hash del pagamento. Non contengono il codice segreto della carta. Il marker e correlazione pubblica, NON autenticazione o autorizzazione. Il trasferimento dei 100 USDC PHARAOH rimane immutato.
4. Il listener/backfill e i percorsi ordinari riservano entrambi i namespace. Il nuovo intento marcato NON causa piu un blocco generico per wallet/importo. Il completamento/assegnazione PHARAOH passa soltanto dalle capability dedicate e dalle prove persistite. Il sistema verifica transazione, ricevuta, importi, mittente, destinatario, blocco e ordine canonico.
5. Sessioni precedenti senza marker: conservare i record. Solo hash gia esattamente associati sono ammessi al recupero automatico; pagamenti/registrazioni anonimi non associati richiedono riconciliazione manuale. Un nuovo intento non puo essere trasformato in legacy. Nessun invio automatico sostitutivo. Il blocco conservativo per le vecchie sessioni anonime resta.
6. Importi 2+100 USDC, un RGx al pagatore, HUMAN e PILETTA ROG e ingresso PHARAOH differiti fino all'attivazione, scadenza/fallback a tre mesi: invariati rispetto al candidato precedente. Nessuna modifica alle regole economiche.

## Uso locale sul Mac
Estrarre questo kit in Downloads e avviare `BUILD_AND_TEST_MARKER.sh`. Lo script riutilizza le due ZIP GitHub review gia in Downloads, la ZIP frontend del 4 novembre e le dipendenze in SMARTBOX_QA.pxLjeU. Non installa npm o Docker, non avvia i backend, non legge credenziali produzione; avvia solo un cluster PostgreSQL 16 temporaneo su 127.0.0.1 e lo arresta al termine. Controlli degli hash, patch con ancoraggi esatti, test offline, test PostgreSQL isolati. In caso di errore si ferma, senza generare i tre archivi finali. Le copie di partenza rimangono intatte.

Se tutte le verifiche locali hanno esito PASS, produce tre ZIP NON DEPLOY e SHA256 nella nuova directory `SMARTBOX_MARKER_QA.*`. Per un nome diverso della ZIP frontend, il secondo argomento e il percorso esatto dell'archivio; il primo argomento e il percorso della precedente directory QA.

## Evidenze e limiti
- `EVIDENZE/MARKER_OFFLINE.log`: 205 test superati qui (153 regressione STEP65/cumulativa + 25 proof layer + 9 runtime RPC/fence + 18 frontend recuperato/bundle). La prova usa fixture e mock, non invia transazioni.
- Controlli di sintassi Node e Bash eseguiti. Gli ancoraggi di patch nei quattro file letti da GitHub sono stati verificati sui commit esatti; due ulteriori file sono verificati da hash/ancoraggi durante l'assemblaggio. Le modifiche ai file GitHub sono fornite come patch riproducibili, non come repository completi gia assemblati nell'ambiente dell'assistente.
- Compatibilita eth_call al blocco 98652581: riportata dal terminale utente, due chiamate originali/marcate con risultato identico. Non e una transazione firmata ne un test end-to-end.
- Il collaudo PostgreSQL di QUESTO candidato, la materializzazione reale (non il mock), l'effettivo flusso browser/MetaMask su Polygon, la riconciliazione manuale legacy e la concorrenza/ripresa multi-dispositivo non sono certificati. Verificare anche la cache dei chunk e l'effettivo CID/ENS prima di una pubblicazione. Il bundle modificato conserva il filename storico: un client con cache vecchia va escluso da un eventuale rilascio. Il journal locale esistente non dimostra l'esclusione di doppi invii da dispositivi diversi.
- Il frontend recuperato e una ricostruzione dei moduli JavaScript Smartbox, NON il TypeScript completo aggiornato.
- Non autorizzato per deploy. Non usare fondi reali per questo collaudo.
