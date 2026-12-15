// Áreas de interesse do Artur (R4 em neurorradiologia e cabeça e pescoço): do nome do exame -> área e região.
// Arquivo IGUAL na extensão (lib/) e no Radio (laudos/lib/): ao mudar um, copiar para o outro. Só regras, sem dados.
// Um exame combinado ("TC CRÂNIO E SEIOS DA FACE") entra em todas as regiões que cita.
export const AREAS = [
  { id: "neuro", nome: "Neuro", regioes: [
    ["cranio", "Crânio"], ["angio-cranio", "Angio de Crânio"], ["hipofise", "Hipófise"],
    ["fossa", "Fossa Posterior"], ["perfusao", "Perfusão e Espectroscopia"],
    ["coluna-cervical", "Coluna Cervical"], ["coluna-toracica", "Coluna Torácica"], ["coluna-lombar", "Coluna Lombossacra"],
    ["coluna", "Coluna (Outras)"], ["plexo", "Plexos"],
  ] },
  { id: "cp", nome: "Cabeça e Pescoço", regioes: [
    ["seios", "Seios da Face"], ["mastoides", "Mastoides"], ["pescoco", "Pescoço"], ["laringe", "Laringe e Faringe"],
    ["orbitas", "Órbitas"], ["base", "Base do Crânio"], ["atm", "ATM"], ["mandibula", "Mandíbula e Maxila"],
    ["boca", "Boca"], ["salivares", "Glândulas Salivares"], ["tireoide", "Tireoide"],
    ["angio-cervical", "Angio Cervical"],
  ] },
];
// fora do foco de R4, mas aparecem na busca: ficam em áreas próprias, em vez de "sem região". Não entram em AREAS (o Radio mostra um cartão por AREAS)
export const AREAS_FORA = [
  { id: "msk", nome: "Musculoesquelético", regioes: [["mao", "Mão e Dedos"], ["axila", "Axila"]] },
  { id: "pelve", nome: "Pelve e Abdome", regioes: [["sinfise", "Sínfise Púbica"], ["assoalho", "Assoalho Pélvico"]] },
];
export const AREAS_TODAS = [...AREAS, ...AREAS_FORA];
// vasos do pescoço interessam às duas áreas; a base do crânio e o conduto auditivo também
const TAMBEM = { "angio-cervical": ["neuro"], base: ["neuro"] };
export const NOME_REGIAO = Object.fromEntries(AREAS_TODAS.flatMap((a) => a.regioes));
export const NOME_AREA = Object.fromEntries(AREAS_TODAS.map((a) => [a.id, a.nome]));
const AREA_DA_REGIAO = Object.fromEntries(AREAS_TODAS.flatMap((a) => a.regioes.map(([r]) => [r, a.id])));
export const areasDaRegiao = (r) => [AREA_DA_REGIAO[r], ...(TAMBEM[r] || [])].filter(Boolean);
export const regioesDaArea = (id) => [...(AREAS_TODAS.find((a) => a.id === id)?.regioes || []).map(([r]) => r),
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
    else if (!base && !tem(/\b(?:nervos?|pares) crania/) && tem(/\bcranio|\bcrania|\bencefal|\bcerebr|\bintracran|\bwillis\b|\bneuro|\bsnc\b|\bsistema nervoso|\bmening|\bhipocamp|\bepileps|\bventricul(?:o|os) cerebra|\bcabeca(?! (?:de |do |da )?(?:femur|femora|radi|umer|pancrea))/)) {
      if (tem(/\bperfusao|\bespectro|\bliquor|\bfluxo\b|\bcisterno|\btractograf|\bfuncional\b/)) out.add("perfusao");
      else out.add(angio ? "angio-cranio" : "cranio");
    } else if (tem(/\bcisternograf|\bliquoric|\btractograf/)) out.add("perfusao");
    if (tem(/\bhipofis|\bselar?\b|\bturcica\b/)) out.add("hipofise");
    if (tem(/\bfossa posterior|\bpontocerebelar|\bponto cerebelar|\btrigem|\b(?:nervos?|pares) (?:cranian|facia)|\bcerebel/)) out.add("fossa");
    if (tem(/\bplexos?\b/)) out.add("plexo");
    if (tem(/\bpolegar|\bquirodactil|\bdedos? da mao|\bdedos? das maos/)) out.add("mao");
    if (tem(/\baxila/)) out.add("axila");
    if (tem(/\bsinfise/)) out.add("sinfise");
    if (tem(/\bdefec|\bassoalho pelvic|\bproctograf/)) out.add("assoalho");

    if (tem(/\bparanasa|\bseios?\b|\bface\b|\bfacia(?:l|is)\b|\bmaxilo ?facia|\bnasa(?:l|is)\b|\bnariz\b|\bzigoma|\bsinus\b/) && !tem(/\bseio venoso|\bseios venosos|\bnervos? facia/)) out.add("seios");
    if (tem(/\bmastoid|\bouvido|\borelha|\boss(?:o|os) tempora|\btempora(?:l|is)\b|\bcondutos? auditiv|\bcoclea|\bpetros|\brochedo/) && !tem(/\blobos? tempora/)) out.add("mastoides");
    if (tem(/\borbita|\blacrima|\bnervos? optic|\bocular|\bolhos?\b/)) out.add("orbitas");
    if (tem(/\btemporo ?mandibul|\batms?\b/)) out.add("atm");
    else if (tem(/\bmandibul|\bmaxila(?:r|res|s)?\b|\bdent|\bodonto|\barcada/) && !tem(/\bsubmandibul/) && !tem(/\bseios?\b/)) out.add("mandibula");
    if (tem(/\bboca\b|\blingua|\bcavidade oral|\bassoalho bucal|\bpalato|\bglossa/)) out.add("boca");
    if (tem(/\bsalivar|\bparotid|\bsubmandibul|\bsialo/)) out.add("salivares");
    if (tem(/\btireoid|\btiroid|\bparatir/)) out.add("tireoide");
    if (tem(/\blaring|\bfaring|\b(?:naso|rino|oro|hipo)faring|\bcavum\b|\bcordas? voca|\bpregas? voca|\badenoid|\btraqueia/)) out.add("laringe");

    const cervical = tem(/\bcervica(?:l|is)\b/), pescoco = tem(/\bpescoco|\bpartes moles cervica|\bregiao cervical|\bsupraclavicular|\blinfonodos? cervica/);
    if (tem(/\bcarotid|\btroncos? supra/) || (angio && (cervical || pescoco || tem(/\bvertebrais\b/)))) out.add("angio-cervical");
    else if (pescoco) out.add("pescoco");
    else if (cervical && !tem(/\bplexo/)) {
      if (coluna || ehRM) out.add("coluna-cervical");       // "RM CERVICAL" é coluna; "TC CERVICAL" é pescoço
      else out.add("pescoco");
    }
    if (coluna && tem(/\btoracic[ao]\b|\bdorsa(?:l|is)\b/)) out.add("coluna-toracica");
    const lombar = tem(/\blombar\b|\blombossacr|\blombosacr/) && !tem(/\bplexo|\bregiao lombar|\bparede/);
    if (lombar || (coluna && tem(/\bsacr[ao]\b|\bsacral\b|\bcoccix|\blombar/))) out.add("coluna-lombar");
    if (!coluna && tem(/\bsacro\b|\bcoccix/) && !tem(/\biliac/)) out.add("coluna-lombar");
    if (coluna && COLUNA.test(t) && out.size === antes && !tem(/\bcervical|\btoracic|\bdorsal|\blombar|\bsacr/)) out.add("coluna");
  }
  return [...out];
}

// o nome cita outra parte do corpo? (para separar "não é da área" de "nome que as regras não conhecem")
const OUTRA_PARTE = /\btorax|\btoraci|\babdo|\bpelv|\bbacia|\bquadri|\bjoelho|\btornozel|\bpes?\b|\bantepe|\bmaos?\b|\bpunho|\bcotovel|\bombro|\bumer|\bfemu|\bfemo|\bcoxa|\bpernas?\b|\bbraco|\bantebraco|\bescapul|\bclavicul|\bestern|\bcostela|\bcosta(?:l|is)\b|\bmama|\bprostat|\buter|\brins?\b|\brena(?:l|is)\b|\buri|\buro|\bhepa|\bfigado|\bcolangio|\bbilia|\bpancrea|\bentero|\bintestin|\bcolon|\bcardi|\bcoracao|\bcoronar|\baort|\biliac|\bsacro ?iliac|\bpulmo|\bmediastin|\bmembros?\b|\barticula|\boss(?:o|os|ea|eo)\b|\bmuscul|\bpartes moles|\bcalcio|\bcorpo\b|\badrena|\bsuprarrena|\bfeta|\bobstetr|\btestic|\bescrot|\bpenis|\bperin|\bana(?:l|is)\b|\bretal|\breto\b|\bparede|\bdedo|\bpolegar|\bquirodactil|\baxila|\bsinfise|\bdefec|\bcalcane|\btransvagin|\btireoid|\bescanometr|\bdensitometr|\blombar/;
export const ehOutraParte = (nome) => OUTRA_PARTE.test(limpo(nome));

// laudo salvo -> regiões: pelo título; se ele não disser a parte do corpo ("TC", "OUTROS LAUDOS"), pela descrição do portal
export function regioesDoLaudo(titulo, desc, mod = "") {
  const r = regioesDoExame(titulo, mod);
  return r.length || !desc ? r : regioesDoExame(desc, mod);
}

export const areasDasRegioes = (rs) => AREAS_TODAS.map((a) => a.id).filter((a) => rs.some((r) => areasDaRegiao(r).includes(a)));
