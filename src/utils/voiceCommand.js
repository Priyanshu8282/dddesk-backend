/**
 * Hinglish owner commands for the voice assistant (pure, no database):
 *   "Rahul ki 800 fee cash me add kar do"  -> { kind: 'COLLECT_FEE', name: 'rahul', amount: 800, method: 'cash' }
 *   "Aaj kitne students aaye?"             -> { kind: 'TODAY_ATTENDANCE' }
 *   "Seat A-12 khali hai kya?"             -> { kind: 'SEAT_STATUS', seat: 'A-12', seatKey: 'A12' }
 * Speech engines write Hinglish in Latin script (en-IN) or Devanagari (hi-IN), and spell names loosely
 * ("Rahool", "राहुल"): names are compared by a phonetic key, after turning Devanagari into Latin letters.
 */

const DEV_DIGITS = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

// Devanagari -> Latin, good enough to match names and keywords (not a full transliteration)
const VOWELS = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au' };
const MATRAS = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ं': 'n', 'ँ': 'n', 'ः': 'h' };
const CONSONANTS = {
    'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
    'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
    'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
    'ष': 'sh', 'स': 's', 'ह': 'h', 'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'rh', 'फ़': 'f',
};
const HALANT = '्';
const NUKTA = '़';

const transliterate = (text) => {
    const chars = [...String(text || '').normalize('NFC')];
    let out = '';
    for (let i = 0; i < chars.length; i += 1) {
        let c = chars[i];
        if (chars[i + 1] === NUKTA && CONSONANTS[c + NUKTA]) { c += NUKTA; i += 1; }
        if (CONSONANTS[c]) {
            out += CONSONANTS[c];
            const next = chars[i + 1];
            if (next === HALANT) { i += 1; continue; }
            if (MATRAS[next]) { out += MATRAS[next]; i += 1; continue; }
            // inherent "a", dropped at the end of a word (राहुल -> rahul, not rahula)
            const end = !next || /[\s.,!?।]/.test(next);
            if (!end) out += 'a';
        } else if (VOWELS[c]) out += VOWELS[c];
        else if (MATRAS[c]) out += MATRAS[c];
        else if (DEV_DIGITS[c]) out += DEV_DIGITS[c];
        else if (c === '।') out += '.';
        else out += c;
    }
    return out;
};

const hasDevanagari = (t) => /[ऀ-ॿ]/.test(t);

/** Lower-case Latin text with Devanagari transliterated and spacing tidied */
const normalise = (text) => transliterate(text).toLowerCase().replace(/[“”"']/g, '').replace(/\s+/g, ' ').trim();

/** Sound-alike key for names: "Rahool" ~ "Rahul", "Priyaa" ~ "Priya", "Shweta" ~ "Sweta" */
const phoneticKey = (word) => String(word || '').toLowerCase().replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f').replace(/w/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k').replace(/ck/g, 'k')
    .replace(/sh/g, 's').replace(/([bcdfgjklmnpqrstvx])h/g, '$1')
    .replace(/ee|ii|ie/g, 'i').replace(/oo|uu|ou/g, 'u').replace(/aa/g, 'a').replace(/y$/g, 'i')
    .replace(/(.)\1+/g, '$1')
    .replace(/a$/, '');

const levenshtein = (a, b) => {
    if (a === b) return 0;
    if (!a.length || !b.length) return Math.max(a.length, b.length);
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i += 1) {
        const cur = [i];
        for (let j = 1; j <= b.length; j += 1) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur;
    }
    return prev[b.length];
};

/**
 * How well a spoken name fits a student's name: 0 = not at all. Every spoken word has to fit some word of the name.
 * Exact sound-alike = 3, one letter off (longer words) = 2, start of the word = 1; a full-name match ranks higher.
 */
const nameScore = (spoken, studentName) => {
    const q = String(spoken || '').split(/\s+/).map(phoneticKey).filter(Boolean);
    const n = normalise(studentName).split(/\s+/).map(phoneticKey).filter(Boolean);
    if (!q.length || !n.length) return 0;
    let total = 0;
    for (const w of q) {
        let best = 0;
        for (const x of n) {
            if (w === x) best = Math.max(best, 3);
            else if (w.length >= 4 && x.length >= 4 && levenshtein(w, x) <= 1) best = Math.max(best, 2);
            else if (w.length >= 3 && x.startsWith(w)) best = Math.max(best, 1);
        }
        if (!best) return 0;
        total += best;
    }
    return total + (q.length === n.length ? 1 : 0);
};

// ------------------------------------------------------------------ amounts
const UNITS = { ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, panch: 5, paanch: 5, chhe: 6, che: 6, chah: 6, saat: 7, sat: 7, aath: 8, ath: 8, nau: 9, das: 10, dus: 10, bees: 20, bis: 20, pachas: 50, pachaas: 50 };
const SCALE = { sau: 100, so: 100, hazaar: 1000, hazar: 1000, hajar: 1000, hajaar: 1000, thousand: 1000, hundred: 100 };

/** First money amount in the text and the exact words it came from: "800", "₹1,500", "2k", "aath sau", "dedh hazaar" */
const findAmount = (t) => {
    const digits = t.match(/(?:₹|rs\.?|inr|rupees?)?\s*(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)\s*(k\b|hazaa?r\b|hajaa?r\b|thousand\b)?/i);
    if (digits) {
        let n = Number(digits[1].replace(/,/g, ''));
        if (digits[2]) n *= 1000;
        if (n > 0) return { amount: Math.round(n * 100) / 100, text: digits[0] };
    }
    const halves = t.match(/\b(dedh|derh|dhai|dhaai|sadhe\s+\w+)\s+(sau|hazaa?r|hajaa?r)\b/i);
    if (halves) {
        const scale = /sau/.test(halves[2]) ? 100 : 1000;
        let base = /^de/.test(halves[1]) ? 1.5 : /^dh/.test(halves[1]) ? 2.5 : null;
        if (base === null) { const u = UNITS[halves[1].split(/\s+/)[1]]; base = u ? u + 0.5 : null; }
        if (base) return { amount: base * scale, text: halves[0] };
    }
    const words = t.match(new RegExp(`\\b(${Object.keys(UNITS).join('|')})\\s+(${Object.keys(SCALE).join('|')})\\b`, 'i'));
    if (words) return { amount: UNITS[words[1].toLowerCase()] * SCALE[words[2].toLowerCase()], text: words[0] };
    return null;
};

// ------------------------------------------------------------------ methods
const METHODS = [
    ['upi', /\b(upi|yoopeeaaee|yupiai|gpay|g pay|google pay|phone ?pe|fon ?pe|paytm|bhim|qr)\b/],
    ['card', /\b(card|debit|credit)\b/],
    ['cheque', /\b(cheque|check)\b/],
    ['bank_transfer', /\b(bank|neft|imps|rtgs|transfer|net ?banking)\b/],
    ['online', /\bonline\b/],
    ['cash', /\b(cash|kash|kesh|kaish|kaesh|nakad|naqad|nagad|nakd)\b/],
];
const METHOD_LABEL = { cash: 'Cash', upi: 'UPI', card: 'Card', cheque: 'Cheque', bank_transfer: 'Bank transfer', online: 'Online' };
const findMethod = (t) => (METHODS.find(([, re]) => re.test(t)) || [null])[0];

// Words that are never part of a name in a fee command
const STOP = new Set(`ki ka ke ko ne se me mein mai main mei mai par pe wala wali vala vali fee fees fis phees fess fee's payment paisa paise
rupaye rupay rupaiya rupees rupee rs inr cash kash kesh nakad naqad nagad upi yoopeeaaee yupiai gpay phonepe fonpe paytm bhim online card debit credit cheque check bank neft imps rtgs
transfer net banking add added jod jodo jodna joddo daal daalo dal dalo chadha chadhado kar karo kardo kr krdo karna karke kijiye kijie de do dedo dijiye dijie dena please plz pls jama jamaa collect collected
receive received receiving liye le li lo liya lijiye mile mila mili diye diya di paid pay for of from the a an to and is hai hain tha thi aaj today abhi
ji bhai sir madam mam maam month mahina mahine is us iska uska entry record save update likh likho likhdo note sau so hazaar hazar hajar hajaar thousand
hundred k dedh derh dhai dhaai sadhe ek teen tin char chaar panch paanch chhe che chah saat sat aath ath nau das dus bees bis pachas pachaas wale ji
seat seet kee kaa kai men mem kaish kaesh phees phis jamaa karen karie kariye dijiye lijiye vaale vaali waale waali me's student students bacche bachhe bacha baccha ladka ladki naam name hai.`.split(/\s+/).filter(Boolean));

const COLLECT_HINT = /\b(fee|fees|fis|phees|payment|paise|paisa|rupaye|rupay|rupees|rs|inr|jama|jamaa|collect|received?|liye|le li|liya|mile|mila|diye|diya|paid|add|jod|jodo|daal|daalo|dal|dalo|entry)\b|₹/;
const QUESTION_HINT = /\b(kitni|kitna|kitne|how much|how many|kya|baaki|baki|bakaya|pending|due|remaining)\b|\?/;

const SPOKEN_LETTERS = { e: 'A', ae: 'A', bee: 'B', bi: 'B', see: 'C', si: 'C', dee: 'D', di: 'D', ee: 'E', eph: 'F', ef: 'F', jee: 'G', ji: 'G', ech: 'H', aai: 'I', je: 'J', ke: 'K', el: 'L', em: 'M', en: 'N', o: 'O', pee: 'P', pi: 'P' };

/** Spoken seat number: "seat A-12", "seat no 12", "A 12 seat", "सीट ए-12" (after transliteration) */
const findSeat = (t) => {
    const m = t.match(/\bseat\s*(?:no\.?|number|nambar|nmbr|num)?\s*([a-z]{0,3})\s*-?\s*(\d{1,4})\s*([a-z]?)\b/i)
        || t.match(/\b([a-z]{1,3})\s*-?\s*(\d{1,4})\s*([a-z]?)\s+(?:seat|wali seat|vali seat)\b/i)
        || t.match(/\b([a-z]{1,3})\s*-?\s*(\d{1,4})\s*([a-z]?)\s+(?:wale|wali|vale|vali|waale|waali|vaale|vaali)\b/i)
        || t.match(/\bseet\s*([a-z]{0,3})\s*-?\s*(\d{1,4})\s*([a-z]?)\b/i);
    if (!m) return null;
    // a seat letter spoken in Hindi comes out as its name: ए -> 'e' means A, बी -> 'bee' means B
    const letters = (SPOKEN_LETTERS[(m[1] || '').toLowerCase()] || m[1] || '').toUpperCase();
    const label = `${letters}${letters ? '-' : ''}${m[2]}${(m[3] || '').toUpperCase()}`;
    return { seat: label, seatKey: label.replace(/[^A-Z0-9]/g, ''), text: m[0] };
};

/** Should the reply be in Hinglish? (Devanagari, or common Hindi words written in Latin letters) */
const isHinglish = (raw) => hasDevanagari(raw)
    || /\b(aaj|kitne|kitna|kitni|hai|hain|kya|kar|karo|kardo|ki|ka|ke|me|mein|khali|baaki|jama|aaye|aaya|bata|batao|dikhao|nahi|haan|kaun|abhi|wala|wali|wale|se|ne|liye|diye|liya|diya|karna|kijiye|dijiye)\b/i.test(raw);

/**
 * What the owner asked for, or { kind: null } when it is none of the voice commands (the normal assistant answers).
 */
const parseVoiceCommand = (raw) => {
    const t = normalise(raw).replace(/[०-९]/g, (d) => DEV_DIGITS[d]);
    const hinglish = isHinglish(raw);

    // the seat number is taken out first, so its digits are never read as money
    const seat = findSeat(t);
    const amount = findAmount(seat ? t.replace(seat.text, ' ') : t);
    const isFee = !!amount && COLLECT_HINT.test(t);
    // a seat number without money: "seat A-12 khali hai?", "A-12 par kaun hai?"
    if (seat && !isFee) return { kind: 'SEAT_STATUS', seat: seat.seat, seatKey: seat.seatKey, hinglish };

    // money + a fee word, and not a question about dues: record a fee
    if (isFee && !(QUESTION_HINT.test(t) && !/\b(add|jama|collect|liye|le li|liya|received?|mile|mila|diye|diya|paid|entry|kar do|kardo|karo)\b/.test(t))) {
        const method = findMethod(t);
        const rest = (seat ? t.replace(seat.text, ' ') : t).replace(amount.text, ' ');
        const name = rest.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w) && w.length > 1).join(' ').trim();
        return { kind: 'COLLECT_FEE', name, seatKey: seat ? seat.seatKey : null, amount: amount.amount, method, hinglish };
    }

    // "aaj kitne aaye", "how many came today", "abhi kitne andar hain"
    if (/\b(aaj|aj|today|abhi|aaj ke din)\b/.test(t) && /\b(aaye|aaya|aye|aayi|aae|aai|aa gaye|aagaye|came|come|present|haziri|hajiri|attendance|attend|andar|inside|kitne|kitna|how many)\b/.test(t)
        && !/\b(fees?|payments?|collections?|kamai|seats?|plans?|expir\w*|renew\w*|complaints?|due|dues|revenue)\b/.test(t)) {
        return { kind: 'TODAY_ATTENDANCE', hinglish };
    }
    return { kind: null, hinglish };
};

module.exports = { parseVoiceCommand, nameScore, phoneticKey, transliterate, findAmount, findMethod, findSeat, isHinglish, METHOD_LABEL, normalise };
