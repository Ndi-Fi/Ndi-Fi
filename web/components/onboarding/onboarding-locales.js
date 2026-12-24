/**
 * Localised copy for the onboarding tour and hints (English, Spanish, French).
 *
 * English is read straight from `DEFAULT_STEPS` / `DEFAULT_HINTS` so the model
 * stays the single source for it. Other locales override text by step or hint
 * id; anything a locale leaves out falls back to English, and
 * `onboarding-locales.test.js` fails if a locale is missing a key.
 *
 * Usage:
 *   const t = getTourStrings(document.documentElement.lang); // 'es-MX' → es
 *   const step = localizeStep(controller.state.step, 'fr');
 *   t.ui.progress(2, 6) // "Étape 2 sur 6"
 */

import { DEFAULT_HINTS, DEFAULT_STEPS } from './onboarding-model.js';

export const DEFAULT_LOCALE = 'en';

const UI = Object.freeze({
  en: Object.freeze({
    progress: (n, total) => `Step ${n} of ${total}`,
    skip: 'Skip tour',
    back: 'Back',
    next: 'Next',
    finish: 'Finish',
    connectWallet: 'Connect wallet',
    acknowledge: 'I understand how borrowing, health factor and liquidation work.',
    gotIt: 'Got it',
    keyboardHelp: 'Use the left and right arrow keys to move between steps, or Escape to skip.',
  }),
  es: Object.freeze({
    progress: (n, total) => `Paso ${n} de ${total}`,
    skip: 'Saltar recorrido',
    back: 'Atrás',
    next: 'Siguiente',
    finish: 'Finalizar',
    connectWallet: 'Conectar billetera',
    acknowledge: 'Entiendo cómo funcionan el préstamo, el factor de salud y la liquidación.',
    gotIt: 'Entendido',
    keyboardHelp: 'Usa las flechas izquierda y derecha para moverte entre pasos, o Escape para saltar.',
  }),
  fr: Object.freeze({
    progress: (n, total) => `Étape ${n} sur ${total}`,
    skip: 'Passer la visite',
    back: 'Retour',
    next: 'Suivant',
    finish: 'Terminer',
    connectWallet: 'Connecter un portefeuille',
    acknowledge: 'Je comprends le fonctionnement de l’emprunt, du facteur de santé et de la liquidation.',
    gotIt: 'Compris',
    keyboardHelp: 'Utilisez les flèches gauche et droite pour changer d’étape, ou Échap pour passer.',
  }),
});

const STEPS = {
  es: {
    welcome: {
      title: 'Bienvenido a Ndi-Fi',
      body: 'Presta, pide prestado y haz staking en Ethereum y Stellar. Este recorrido de 1 minuto te muestra lo básico: puedes saltarlo y repetirlo cuando quieras desde Ayuda.',
    },
    'connect-wallet': {
      title: 'Conéctate cuando quieras',
      body: 'Puedes ver tasas y fondos sin billetera. Conecta una cuando quieras depositar, pedir prestado o hacer staking.',
    },
    deposit: {
      title: 'Gana depositando',
      body: 'Deposita en el vault de préstamos para ganar intereses. Recibes participaciones del vault que aumentan de valor a medida que los prestatarios pagan intereses.',
    },
    'borrow-risk': {
      title: 'Pedir prestado tiene riesgos',
      body: 'Pedir prestado te permite obtener un préstamo con garantía. Lee esto antes de tu primer préstamo.',
      points: [
        'Tu factor de salud compara tu garantía con tu deuda. Por encima de 1,00 tu posición es segura.',
        'Si los precios cambian y tu factor de salud baja de 1,00, tu posición puede ser liquidada.',
        'La liquidación vende parte de tu garantía para pagar la deuda, más una penalización de hasta el 20 %.',
        'Pide prestado muy por debajo de tu límite y vigila tu factor de salud, sobre todo cuando el mercado es volátil.',
      ],
    },
    stake: {
      title: 'Haz staking para ganar NDI',
      body: 'Haz staking de tokens para ganar recompensas en NDI. Retirar el staking tiene un periodo de espera antes de poder sacar los fondos.',
    },
    done: {
      title: 'Todo listo',
      body: 'Empieza con un depósito pequeño para ver cómo funciona. Repite este recorrido cuando quieras desde el menú Ayuda.',
    },
  },
  fr: {
    welcome: {
      title: 'Bienvenue sur Ndi-Fi',
      body: 'Prêtez, empruntez et stakez sur Ethereum et Stellar. Cette visite d’une minute vous fait faire le tour : vous pouvez la passer et la revoir à tout moment depuis l’Aide.',
    },
    'connect-wallet': {
      title: 'Connectez-vous quand vous voulez',
      body: 'Vous pouvez consulter les taux et les pools sans portefeuille. Connectez-en un pour déposer, emprunter ou staker.',
    },
    deposit: {
      title: 'Gagnez en déposant',
      body: 'Déposez dans le vault de prêt pour percevoir des intérêts. Vous recevez des parts du vault dont la valeur augmente à mesure que les emprunteurs paient des intérêts.',
    },
    'borrow-risk': {
      title: 'Emprunter comporte des risques',
      body: 'Emprunter vous permet d’obtenir un prêt contre une garantie. Lisez ceci avant votre premier prêt.',
      points: [
        'Votre facteur de santé compare votre garantie à votre dette. Au-dessus de 1,00, votre position est sûre.',
        'Si les prix évoluent et que votre facteur de santé passe sous 1,00, votre position peut être liquidée.',
        'La liquidation vend une partie de votre garantie pour rembourser la dette, plus une pénalité pouvant aller jusqu’à 20 %.',
        'Empruntez bien en dessous de votre limite et surveillez votre facteur de santé, surtout quand le marché est volatil.',
      ],
    },
    stake: {
      title: 'Stakez pour gagner des NDI',
      body: 'Stakez des tokens pour gagner des récompenses en NDI. Le retrait du staking comporte un délai d’attente avant de pouvoir récupérer vos fonds.',
    },
    done: {
      title: 'Tout est prêt',
      body: 'Commencez par un petit dépôt pour voir comment ça marche. Revoyez cette visite à tout moment depuis le menu Aide.',
    },
  },
};

const HINTS = {
  es: {
    'deposit-shares': {
      title: 'Sobre las participaciones del vault',
      body: 'Tu depósito se convierte en participaciones. Retira cuando quieras por su valor actual, siempre que el vault tenga liquidez.',
    },
    'borrow-health-factor': {
      title: 'Mantén un margen de seguridad',
      body: 'Procura un factor de salud superior a 1,5 para que los cambios normales de precio no te pongan en riesgo de liquidación.',
    },
    'health-factor-low': {
      title: 'Tu factor de salud está bajando',
      body: 'Paga parte del préstamo o añade garantía para alejarte de la liquidación.',
    },
    'stake-cooldown': {
      title: 'Retirar el staking lleva tiempo',
      body: 'Primero solicita el retiro; podrás completarlo después del periodo de espera. El retiro de emergencia es inmediato, pero pierdes las recompensas pendientes.',
    },
    'wrong-network': {
      title: 'Cambia de red desde aquí',
      body: 'Usa el botón de red en la cabecera para pasar de Ethereum a Stellar.',
    },
  },
  fr: {
    'deposit-shares': {
      title: 'À propos des parts du vault',
      body: 'Votre dépôt est converti en parts. Retirez à tout moment pour leur valeur actuelle, tant que le vault dispose de liquidités.',
    },
    'borrow-health-factor': {
      title: 'Gardez une marge de sécurité',
      body: 'Visez un facteur de santé supérieur à 1,5 pour que les variations de prix habituelles ne vous exposent pas à une liquidation.',
    },
    'health-factor-low': {
      title: 'Votre facteur de santé baisse',
      body: 'Remboursez une partie de votre prêt ou ajoutez de la garantie pour vous éloigner de la liquidation.',
    },
    'stake-cooldown': {
      title: 'Le retrait du staking prend du temps',
      body: 'Demandez d’abord un retrait ; vous pourrez le finaliser après le délai d’attente. Le retrait d’urgence est immédiat mais vous perdez les récompenses en attente.',
    },
    'wrong-network': {
      title: 'Changez de réseau ici',
      body: 'Utilisez le bouton de réseau dans l’en-tête pour passer d’Ethereum à Stellar.',
    },
  },
};

function englishSteps() {
  return Object.fromEntries(
    DEFAULT_STEPS.map((s) => [s.id, { title: s.title, body: s.body, ...(s.points ? { points: [...s.points] } : {}) }]),
  );
}

function englishHints() {
  return Object.fromEntries(Object.entries(DEFAULT_HINTS).map(([id, h]) => [id, { title: h.title, body: h.body }]));
}

/** Locales with tour copy, e.g. ['en', 'es', 'fr']. */
export const SUPPORTED_LOCALES = Object.freeze(Object.keys(UI));

/** Map any BCP 47 tag ('es-MX', 'FR', '') to a supported locale. */
export function resolveLocale(tag) {
  const base = String(tag ?? '')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  return SUPPORTED_LOCALES.includes(base) ? base : DEFAULT_LOCALE;
}

/** All tour strings for a locale: `{ locale, ui, steps, hints }`. */
export function getTourStrings(tag) {
  const locale = resolveLocale(tag);
  return {
    locale,
    ui: UI[locale],
    steps: locale === DEFAULT_LOCALE ? englishSteps() : STEPS[locale],
    hints: locale === DEFAULT_LOCALE ? englishHints() : HINTS[locale],
  };
}

/** A step with its title/body/points in `tag`'s language (English fallback per field). */
export function localizeStep(step, tag) {
  if (!step) return step;
  const copy = getTourStrings(tag).steps[step.id] ?? {};
  return { ...step, title: copy.title ?? step.title, body: copy.body ?? step.body, points: copy.points ?? step.points };
}

/** A hint with its title/body in `tag`'s language (English fallback per field). */
export function localizeHint(hint, tag) {
  if (!hint) return hint;
  const copy = getTourStrings(tag).hints[hint.id] ?? {};
  return { ...hint, title: copy.title ?? hint.title, body: copy.body ?? hint.body };
}

/** The raw per-locale tables, for parity tests. */
export const LOCALE_TABLES = Object.freeze({ ui: UI, steps: STEPS, hints: HINTS });
