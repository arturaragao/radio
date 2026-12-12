// Áreas de interesse do Artur (R4 em neurorradiologia e cabeça e pescoço): do nome do exame -> área e região.
// Arquivo IGUAL na extensão (lib/) e no Radio (laudos/lib/): ao mudar um, copiar para o outro. Só regras, sem dados.
// Um exame combinado ("TC CRÂNIO E SEIOS DA FACE") entra em todas as regiões que cita.
export const AREAS = [
  { id: "neuro", nome: "Neuro", regioes: [
    ["cranio", "Crânio / encéfalo"], ["angio-cranio", "Angio de crânio"], ["hipofise", "Hipófise / sela túrcica"],
    ["fossa", "Fossa posterior / nervos cranianos"], ["perfusao", "Perfusão, espectroscopia e liquor"],
    ["coluna-cervical", "Coluna cervical"], ["coluna-toracica", "Coluna torácica"], ["coluna-lombar", "Coluna lombossacra"],
    ["coluna", "Coluna (outras) / medula"], ["plexo", "Plexos"],
  ] },
  { id: "cp", nome: "Cabeça e Pescoço", regioes: [
    ["seios", "Seios da face / face"], ["mastoides", "Mastoides / ouvidos"], ["pescoco", "Pescoço"], ["laringe", "Laringe / faringe"],
    ["orbitas", "Órbitas"], ["base", "Base do crânio"], ["atm", "ATM"], ["mandibula", "Mandíbula / maxila / dentes"],
    ["boca", "Boca / língua"], ["salivares", "Glândulas salivares"], ["tireoide", "Tireoide / paratireoides"],
    ["angio-cervical", "Angio cervical / carótidas"],
  ] },
];
// vasos do pescoço interessam às duas áreas; a base do crânio e o conduto auditivo também
const TAMBEM = { "angio-cervical": ["neuro"], base: ["neuro"] };
export const NOME_REGIAO = Object.fromEntries(AREAS.flatMap((a) => a.regioes));
export const NOME_AREA = Object.fromEntries(AREAS.map((a) => [a.id, a.nome]));
const AREA_DA_REGIAO = Object.fromEntries(AREAS.flatMap((a) => a.regioes.map(([r]) => [r, a.id])));
export const areasDaRegiao = (r) => [AREA_DA_REGIAO[r], ...(TAMBEM[r] || [])].filter(Boolean);
export const regioesDaArea = (id) => [...(AREAS.find((a) => a.id === id)?.regioes || []).map(([r]) => r),
  ...Object.keys(TAMBEM).filter((r) => TAMBEM[r].includes(id))];

const limpo = (t) => String(t || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const ANGIO = /\bangio|\barteria(?:s|l)?\b|\bvenos[oa]\b|\bvasos\b/;
const COLUNA = /\bcolunas?\b|\bcol\b|\bvertebra(?:l|is|s)?\b|\braqui|\bmedula(?:r)?\b|\bmielo/;
const NOVO_EXAME = /\b(?:tc|rm|rnm|rmn|angio\w*|tomo\w*|resson\w*)\b/;

// nome do exame (título ou descrição do portal) -> ["cranio", "seios", ...] ([] = fora das duas áreas)
export function regioesDoExame(nome, mod = "") {
  const tudo = limpo(nome).replace(/\bangio\s*-\s*/g, "angio ").replace(/\bcranio\s*-?\s*(?:cervical|vertebral)\b/g, "craniocervical")
    .replace(/\bcervico\s*-?\s*/g, "cervical ").replace(/\btoraco\s*-?\s*/g, "toracica ").replace(/\blombo\s*-?\s*/g, "lombar ");
  const ehRM = /\b(?:rm|rnm|rmn)\b|ressonancia/.test(tudo) || /\bMR\b/i.test(mod) || /^RM$/i.test(mod);
  const out = new Set();
  let angio = false, coluna = false;
  // "COLUNA CERVICAL E TORÁCICA", "ANGIO-RM DE CRÂNIO E PESCOÇO": o pedaço seguinte herda coluna/angio até vir outro exame
  for (const ped of tudo.split(/\s+e\s+|[+,;/&|]|\s+com\s+/)) {
    const t = ` ${ped.replace(/[^a-z0-9]+/g, " ").trim()} `;
    if (!t.trim()) continue;
    if (NOVO_EXAME.test(t)) { angio = false; coluna = false; }
    if (ANGIO.test(t)) angio = true;
    if (COLUNA.test(t) && !angio) coluna = true;
    const tem = (re) => re.test(t);
    const antes = out.size;

    const base = tem(/\bbase (?:de |do )?cranio\b/);
    if (base) out.add("base");
    if (tem(/\bcraniocervical\b/)) out.add("coluna-cervical");
    else if (!base && tem(/\bcranio|\bcrania|\bencefal|\bcerebr|\bintracran|\bwillis\b|\bneuroeixo\b/)) {
      if (tem(/\bperfusao|\bespectro|\bliquor|\bfluxo\b|\bcisterno|\btractograf|\bfuncional\b/)) out.add("perfusao");
      else out.add(angio ? "angio-cranio" : "cranio");
    } else if (tem(/\bcisternograf|\bliquoric|\btractograf/)) out.add("perfusao");
    if (tem(/\bhipofis|\bselar?\b|\bturcica\b/)) out.add("hipofise");
    if (tem(/\bfossa posterior|\bpontocerebelar|\bponto cerebelar|\btrigem|\bnervos? (?:cranian|facia)|\bcerebel/)) out.add("fossa");
    if (tem(/\bplexos?\b/)) out.add("plexo");

    if (tem(/\bparanasa|\bseios?\b|\bface\b|\bfacia(?:l|is)\b|\bmaxilo ?facia|\bnasa(?:l|is)\b|\bnariz\b/) && !tem(/\bseio venoso|\bseios venosos|\bnervos? facia/)) out.add("seios");
    if (tem(/\bmastoid|\bouvido|\borelha|\boss(?:o|os) tempora|\btempora(?:l|is)\b|\bcondutos? auditiv|\bcoclea/) && !tem(/\blobos? tempora/)) out.add("mastoides");
    if (tem(/\borbita|\blacrima/)) out.add("orbitas");
    if (tem(/\btemporo ?mandibul|\batms?\b/)) out.add("atm");
    else if (tem(/\bmandibul|\bmaxila(?:r|res|s)?\b|\bdent|\bodonto|\barcada/) && !tem(/\bsubmandibul/) && !tem(/\bseios?\b/)) out.add("mandibula");
    if (tem(/\bboca\b|\blingua|\bcavidade oral|\bassoalho bucal/)) out.add("boca");
    if (tem(/\bsalivar|\bparotid|\bsubmandibul|\bsialo/)) out.add("salivares");
    if (tem(/\btireoid|\btiroid|\bparatir/)) out.add("tireoide");
    if (tem(/\blaring|\bfaring|\b(?:naso|rino|oro|hipo)faring|\bcavum\b|\bcordas? voca/)) out.add("laringe");

    const cervical = tem(/\bcervica(?:l|is)\b/), pescoco = tem(/\bpescoco|\bpartes moles cervica|\bregiao cervical/);
    if (tem(/\bcarotid|\btroncos? supra/) || (angio && (cervical || pescoco || tem(/\bvertebrais\b/)))) out.add("angio-cervical");
    else if (pescoco) out.add("pescoco");
    else if (cervical && !tem(/\bplexo/)) {
      if (coluna || ehRM) out.add("coluna-cervical");       // "RM CERVICAL" é coluna; "TC CERVICAL" é pescoço
      else out.add("pescoco");
    }
    if (coluna && tem(/\btoracic[ao]\b|\bdorsa(?:l|is)\b/)) out.add("coluna-toracica");
    const lombar = tem(/\blombar\b|\blombossacr|\blombosacr/) && !tem(/\bplexo|\bregiao lombar|\bparede/);
    if (lombar || (coluna && tem(/\bsacr[ao]\b|\bsacral\b|\bcoccix|\blombar/))) out.add("coluna-lombar");
    if (coluna && COLUNA.test(t) && out.size === antes && !tem(/\bcervical|\btoracic|\bdorsal|\blombar|\bsacr/)) out.add("coluna");
  }
  return [...out];
}

export const areasDasRegioes = (rs) => AREAS.map((a) => a.id).filter((a) => rs.some((r) => areasDaRegiao(r).includes(a)));
