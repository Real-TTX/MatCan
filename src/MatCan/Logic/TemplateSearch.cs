using System.Collections.Concurrent;
using MatCan.Core.Documents;

namespace MatCan.Logic;

/// <summary>
/// The search over the templates for people (the gallery "Vorlagen" and the templates on the start page): one ranking for both. A hit in the name of a family or a template counts most, then the variant and
/// the tags, then the occasion, the category and the format; the description only counts for a word that is nowhere else ("Weihnachten" stands in the description of wedding cards, and nobody means those).
/// German words are compared the way people type them: plural and case endings ("Speisekarten"), compounds in both directions ("Karte" finds "Tischkarte", "Hochzeitskarte" finds the wedding cards), the start
/// of a word while it is still being typed, and one typing mistake in a word of five letters or more ("Einladug"). Every word of the question has to fit somewhere; a word no template knows (a name, a place) is
/// left out when the others fit well. Pure functions; the words of a set of templates
/// are kept by their content (<see cref="IndexOf"/>), so a search over the ~700 templates costs a few milliseconds.
/// The motifs of the editor are searched with the same understanding of words (<see cref="MotifSearch"/>). The design assistant has its own ranking (<see cref="AiTemplateSearch"/>): it wants the best few, guesses more and tells the model how sure it is.
/// </summary>
public static class TemplateSearch
{
    /// <summary>A family that fits, with its score. <paramref name="Own"/> says for every variant (in their order) how well it answers the words the name of the family does not answer.</summary>
    public sealed record Hit(TemplateFamilyRow Family, double Score, IReadOnlyList<double> Own)
    {
        /// <summary>
        /// The variant a tile starts with, out of the ones that are allowed (a format filter): "Kindergeburtstag Dino" starts with the dinosaur. What the whole family is about says nothing about a variant:
        /// "Karte Hochzeit" starts with the first design, not with the "Goldene Hochzeit" that says the word twice.
        /// </summary>
        public DesignRow Start(Func<DesignRow, bool> allowed)
        {
            var best = -1;
            for (var i = 0; i < Own.Count; i++)
            {
                if (allowed(Family.Variants[i]) && (best < 0 || Own[i] > Own[best] * 1.02))
                {
                    best = i;
                }
            }

            return Family.Variants[Math.Max(0, best)];
        }
    }

    /// <summary>The weights of the fields. The name of a family says what the thing IS; the name of a template ends with its variant ("... Einladung"), so it counts a little less.</summary>
    private const double WFamily = 10, WName = 8, WVariant = 6, WTags = 6, WKind = 4, WDescription = 1;

    /// <summary>
    /// How well a word fits: the same, an inflected form, the first part of a compound (what it is about: "Geburtstag" in "Geburtstagskarte"; also a word that is still being typed), the last part ("Karte" in
    /// "Tischkarte"), somewhere inside; and what a guess (split or corrected) is worth of that.
    /// </summary>
    private const double QInflected = 0.95, QStart = 0.93, QEnd = 0.75, QInside = 0.5, SplitFactor = 0.75, TypoFactor = 0.85;

    /// <summary>Hits below this share of the best one are left out: next to the Christmas cards nobody wants the one wedding card in winter colours.</summary>
    private const double Cut = 0.4;

    /// <summary>The words of a template, split by how much a hit in them says.</summary>
    private sealed record Fields(string[] Family, string[] Name, string[] Variant, string[] Tags, string[] Kind, string[] Description)
    {
        public IEnumerable<string> Strong => Family.Concat(Name).Concat(Variant).Concat(Tags).Concat(Kind);
    }

    // ------------------------------------------------------------------------------------------------ words, kept by content

    private const int MaxKeptTexts = 20_000;

    private static readonly ConcurrentDictionary<string, string[]> Kept = new(StringComparer.Ordinal);

    private static string[] WordsOf(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return [];
        }

        // templates change rarely and share most of their texts; the limit only keeps a database full of short-lived team templates from growing it for ever
        if (Kept.Count > MaxKeptTexts)
        {
            Kept.Clear();
        }

        return Kept.GetOrAdd(text, static t => AiSearchText.Words(t));
    }

    private static Fields Prepare(TemplateFamilyRow family, DesignRow row)
    {
        var preset = FormatPresets.Find(row.TemplateFormat);
        return new Fields(WordsOf(family.Name), WordsOf(row.Name), WordsOf(row.TemplateVariant), WordsOf(row.TemplateTags),
            [.. WordsOf(row.TemplateOccasion), .. WordsOf(row.Category), .. preset is null ? [] : WordsOf(preset.Name + " " + preset.ShortName)], WordsOf(row.Description));
    }

    /// <summary>A set of templates, ready to be searched: the words of every variant of every family, all of them as sets, and what the words people typed were understood as.</summary>
    private sealed class Index(IReadOnlyList<TemplateFamilyRow> families)
    {
        public Fields[][] Entries { get; } = [.. families.Select(f => f.Variants.Select(v => Prepare(f, v)).ToArray())];

        public HashSet<string> Strong { get; } = new(StringComparer.Ordinal);

        public HashSet<string> All { get; } = new(StringComparer.Ordinal);

        public ConcurrentDictionary<string, List<Reading>> Read { get; } = new(StringComparer.Ordinal);

        public Index Fill()
        {
            foreach (var fields in Entries.SelectMany(e => e))
            {
                Strong.UnionWith(fields.Strong);
                All.UnionWith(fields.Description);
            }

            All.UnionWith(Strong);
            return this;
        }
    }

    private const int MaxIndexes = 8, MaxKeptReadings = 2_000;

    private static readonly ConcurrentDictionary<ulong, Index> Indexes = new();

    /// <summary>The index of the templates, kept by what they say (most people see the same ones, so one is enough for all; a changed name or tag makes a new one).</summary>
    private static Index IndexOf(IReadOnlyList<TemplateFamilyRow> families)
    {
        var key = 14695981039346656037UL;
        void Add(string? text) => key = unchecked((key ^ (uint)(text is null ? 0 : text.GetHashCode(StringComparison.Ordinal))) * 1099511628211UL);
        foreach (var family in families)
        {
            Add(family.Key);
            Add(family.Name);
            foreach (var v in family.Variants)
            {
                Add(v.Name);
                Add(v.TemplateVariant);
                Add(v.TemplateTags);
                Add(v.TemplateOccasion);
                Add(v.Category);
                Add(v.TemplateFormat);
                Add(v.Description);
            }
        }

        if (Indexes.TryGetValue(key, out var index))
        {
            return index;
        }

        if (Indexes.Count >= MaxIndexes)
        {
            Indexes.Clear();
        }

        return Indexes[key] = new Index(families).Fill();
    }

    // ------------------------------------------------------------------------------------------------ one word against another

    private static readonly string[] Endings = ["e", "n", "en", "er", "ern", "es", "s"];

    private static bool IsEnding(ReadOnlySpan<char> rest)
    {
        foreach (var ending in Endings)
        {
            if (rest.SequenceEqual(ending))
            {
                return true;
            }
        }

        return false;
    }

    private static readonly string[] NoTables = ["antisch", "atisch", "etisch", "istisch", "otisch"];

    /// <summary>"Poster" is no plural of "Post", and there is no table in "romantisch" or "minimalistisch".</summary>
    private static bool Unrelated(string shorter, string longer)
        => (shorter == "post" && longer.StartsWith("poster", StringComparison.Ordinal)) || (shorter == "tisch" && NoTables.Any(n => longer.Contains(n, StringComparison.Ordinal)));

    /// <summary>Who types "Geburt" means the child, not the birthday (but may still be typing "Geburtstag").</summary>
    private static bool OnlyBegins(string shorter, string longer) => shorter == "geburt" && longer.StartsWith("geburtstag", StringComparison.Ordinal);

    /// <summary>Two forms of one word: "Karte" and "Karten", "Schild" and "Schilder", "bunte" and "buntes" (umlauts are folded already, so "Gläser" is "glaser").</summary>
    internal static bool Inflected(string a, string b)
    {
        var (shorter, longer) = a.Length <= b.Length ? (a, b) : (b, a);
        if (shorter.Length < 3 || longer.Length - shorter.Length > 3)
        {
            return false;
        }

        if (longer.StartsWith(shorter, StringComparison.Ordinal))
        {
            var ending = longer.AsSpan(shorter.Length);
            return IsEnding(ending) && (shorter.Length >= 4 || ending.Length < 2 || ending.SequenceEqual("en")) && !Unrelated(shorter, longer);
        }

        // both carry an ending: the same rest of four letters or more
        var common = 0;
        while (common < shorter.Length && shorter[common] == longer[common])
        {
            common++;
        }

        return common >= 4 && IsEnding(shorter.AsSpan(common)) && IsEnding(longer.AsSpan(common));
    }

    /// <summary>The word and what is left without an ending: "karten", "karte", "kart". An "er" only goes when nobody knows the word as it is ("Preisschilder"; not "Poster").</summary>
    private static List<string> Bases(string token, IReadOnlySet<string> vocabulary)
    {
        var bases = new List<string> { token };
        foreach (var ending in Endings)
        {
            if (token.Length - ending.Length >= 4 && token.EndsWith(ending, StringComparison.Ordinal) && (!ending.StartsWith("er", StringComparison.Ordinal) || !vocabulary.Contains(token)))
            {
                bases.Add(token[..^ending.Length]);
            }
        }

        return bases;
    }

    /// <summary>The first part of a compound without the letter that joins it ("hochzeits" + "karte"): the ways it can be read as a word.</summary>
    private static IEnumerable<string> FirstParts(string part)
    {
        yield return part;
        foreach (var joint in new[] { "s", "es", "n", "en", "er" })
        {
            if (part.Length - joint.Length >= 3 && part.EndsWith(joint, StringComparison.Ordinal))
            {
                yield return part[..^joint.Length];
            }
        }
    }

    private static bool Known(string word, IReadOnlySet<string> vocabulary) => vocabulary.Contains(word) || Endings.Any(e => vocabulary.Contains(word + e) || (word.Length - e.Length >= 4 && word.EndsWith(e, StringComparison.Ordinal) && vocabulary.Contains(word[..^e.Length])));

    /// <summary>How well a word of the question fits one word of a template: 1 the same, then an inflected form, a part of a compound, somewhere inside; 0 not at all.</summary>
    private static double Quality(string token, List<string> bases, string word, IReadOnlySet<string> vocabulary)
    {
        if (word == token)
        {
            return 1;
        }

        if (Inflected(token, word))
        {
            return QInflected;
        }

        var best = 0.0;
        foreach (var part in bases)
        {
            if (part.Length < 2 || word.Length <= part.Length || Unrelated(part, word))
            {
                continue;
            }

            var at = word.IndexOf(part, StringComparison.Ordinal);
            if (at == 0)
            {
                // the first part of a compound, or a word that is still being typed: two or three letters are a weak hint
                best = Math.Max(best, part.Length >= 4 && !OnlyBegins(part, word) ? QStart : part.Length >= 3 ? 0.55 : 0.4);
                continue;
            }

            if (part.Length < 4)
            {
                continue;
            }

            at = word.LastIndexOf(part, StringComparison.Ordinal);
            var rest = word.AsSpan(at + part.Length);
            // "Karte" in "Speisekarte", but not "Eier" in "Weihnachtsfeier" or "Stern" in "Ostern": what stands before it is a word of its own, or the part is long enough to say so
            if (at < 3 || (part.Length == 4 && !FirstParts(word[..at]).Any(p => Known(p, vocabulary))))
            {
                continue;
            }

            if (rest.Length == 0 || IsEnding(rest))
            {
                best = Math.Max(best, QEnd);
            }
            else if (part.Length >= 5 && rest.Length >= 3)
            {
                best = Math.Max(best, QInside);
            }
        }

        return best;
    }

    /// <summary>One typing mistake at most: a letter too many, too few, a wrong one, or two that changed places.</summary>
    internal static bool OneMistake(string a, string b)
    {
        if (Math.Abs(a.Length - b.Length) > 1 || a == b)
        {
            return a == b;
        }

        var start = 0;
        var shorter = Math.Min(a.Length, b.Length);
        while (start < shorter && a[start] == b[start])
        {
            start++;
        }

        var end = 0;
        while (end < shorter - start && a[a.Length - 1 - end] == b[b.Length - 1 - end])
        {
            end++;
        }

        var restA = a.Length - start - end;
        var restB = b.Length - start - end;
        return (restA <= 1 && restB <= 1) || (restA == 2 && restB == 2 && a[start] == b[start + 1] && a[start + 1] == b[start]);
    }

    // ------------------------------------------------------------------------------------------------ a word of the question, understood

    /// <summary>One reading of a word of the question: the words of the templates it fits with how well, or (a compound nobody has as one word) its parts, which all have to fit.</summary>
    internal sealed record Reading(IReadOnlyList<Dictionary<string, double>> Parts, double Factor);

    private static Dictionary<string, double> Fits(string token, IReadOnlySet<string> vocabulary)
    {
        var bases = Bases(token, vocabulary);
        var fits = new Dictionary<string, double>(StringComparer.Ordinal);
        foreach (var word in vocabulary)
        {
            if (Quality(token, bases, word, vocabulary) is > 0 and var q)
            {
                fits[word] = q;
            }
        }

        return fits;
    }

    /// <summary>
    /// The readings of a word: as it is; as a compound of two known words; and when neither gives anything, the known words that differ by one typing mistake. A guess is only made towards
    /// <paramref name="strong"/> words (names, tags, occasions ...), never towards one that only stands in a description.
    /// </summary>
    internal static List<Reading> Read(string token, IReadOnlySet<string> all, IReadOnlySet<string> strong)
    {
        var readings = new List<Reading>();
        var direct = Fits(token, all);
        if (direct.Count > 0)
        {
            readings.Add(new Reading([direct], 1));
        }

        if (token.Length >= 7)
        {
            for (var i = 3; i <= token.Length - 4; i++)
            {
                var second = token[i..];
                var first = Known(second, strong) ? FirstParts(token[..i]).FirstOrDefault(p => Known(p, strong)) : null;
                if (first is not null)
                {
                    readings.Add(new Reading([Fits(first, all), Fits(second, all)], SplitFactor));
                }
            }
        }

        if (token.Length >= 5 && !direct.Keys.Any(strong.Contains) && readings.All(r => r.Parts.Count == 1))
        {
            // nobody has the word: a typing mistake. "Einladug" is "Einladung", "Geburstag" the start of "Geburtstagskarte" too; the endings are looked at as well ("Einladugen")
            var forms = Bases(token, all).Where(b => b.Length >= 5).ToList();
            var meant = strong.Where(w => forms.Any(f => OneMistake(f, w))).ToList();
            if (meant.Count == 0)
            {
                meant = [.. strong.Where(w => w.Length > token.Length && (OneMistake(token, w[..token.Length]) || OneMistake(token, w[..(token.Length + 1)]))).Take(20)];
            }

            foreach (var word in meant)
            {
                readings.Add(new Reading([Fits(word, all)], TypoFactor));
            }

            // "Hochzeitskrate": a compound no template has as one word, with a mistake in one of its parts
            for (var i = 4; meant.Count == 0 && i <= token.Length - 4; i++)
            {
                var (left, right) = (token[..i], token[i..]);
                var first = FirstParts(left).FirstOrDefault(p => Known(p, strong));
                var second = Known(right, strong) ? right : null;
                first ??= second is not null ? FirstParts(left).Where(p => p.Length >= 5).Select(p => strong.FirstOrDefault(w => OneMistake(p, w))).FirstOrDefault(w => w is not null) : null;
                second ??= first is not null && right.Length >= 5 ? strong.FirstOrDefault(w => OneMistake(right, w)) : null;
                if (first is not null && second is not null)
                {
                    readings.Add(new Reading([Fits(first, all), Fits(second, all)], SplitFactor * TypoFactor));
                }
            }
        }

        return readings;
    }

    internal static double Best(string[] words, Dictionary<string, double> fits)
    {
        var best = 0.0;
        foreach (var word in words)
        {
            if (fits.TryGetValue(word, out var q) && q > best)
            {
                best = q;
            }
        }

        return best;
    }

    /// <summary>What a word is worth for one template: its best field, a little for every other field that has it too, and more the less else the name says ("Gutschein" before "Gutschein für ein Essen").</summary>
    private static double Field(Fields f, Dictionary<string, double> fits, bool description)
    {
        var family = Best(f.Family, fits);
        Span<double> scores = [family * WFamily, Best(f.Name, fits) * WName, Best(f.Variant, fits) * WVariant, Best(f.Tags, fits) * WTags, Best(f.Kind, fits) * WKind];
        double best = 0, sum = 0;
        foreach (var s in scores)
        {
            best = Math.Max(best, s);
            sum += s;
        }

        if (best > 0)
        {
            return best + (0.15 * (sum - best)) + (family > 0 ? 3 * family / f.Family.Length : 0);
        }

        return description ? Best(f.Description, fits) * WDescription : 0;
    }

    /// <summary>Whether the name of the family alone answers the word.</summary>
    private static bool NameAnswers(Fields f, List<Reading> readings) => readings.Any(r => r.Parts.All(p => Best(f.Family, p) > 0));

    private static double Score(Fields f, List<Reading> readings, bool description)
    {
        var best = 0.0;
        foreach (var reading in readings)
        {
            var sum = 0.0;
            foreach (var part in reading.Parts)
            {
                var s = Field(f, part, description);
                if (s <= 0)
                {
                    sum = 0;
                    break;
                }

                sum += s;
            }

            best = Math.Max(best, sum / reading.Parts.Count * reading.Factor);
        }

        return best;
    }

    // ------------------------------------------------------------------------------------------------ the ranking

    /// <summary>
    /// The families that fit the question, best first; null when the question has no word to look for (nothing typed, one letter, only words like "Vorlage" or "für"): then there is nothing to rank and the
    /// gallery stays as it is.
    /// </summary>
    public static IReadOnlyList<Hit>? Rank(IReadOnlyList<TemplateFamilyRow> families, string? query)
    {
        var tokens = AiSearchText.Tokens(query);
        if (tokens.Count == 0)
        {
            return null;
        }

        var index = IndexOf(families);
        var entries = index.Entries;
        if (index.Read.Count > MaxKeptReadings)
        {
            index.Read.Clear();
        }

        // per word: what it is worth for every variant of every family; the descriptions only when no template has the word anywhere else
        var words = new List<Word>();
        var unknown = false;
        foreach (var token in tokens)
        {
            var readings = index.Read.GetOrAdd(token, t => Read(t, index.All, index.Strong));
            var isStrong = true;
            var scores = entries.Select(e => e.Select(v => Score(v, readings, false)).ToArray()).ToArray();
            if (!scores.Any(s => s.Any(x => x > 0)))
            {
                isStrong = false;
                scores = [.. entries.Select(e => e.Select(v => Score(v, readings, true)).ToArray())];
            }

            var known = scores.Count(s => s.Any(x => x > 0));
            if (known == 0)
            {
                unknown = true;
                continue;
            }

            // a word few templates know says more than one that many know ("Dino" more than "Einladung")
            words.Add(new Word(scores, [.. entries.Select(e => NameAnswers(e[0], readings))], Math.Log(1 + (entries.Length / (1.0 + known))), isStrong));
        }

        // next to a word nobody knows, the others have to be good hits: "Einladung Bernd" is an invitation, but a chance word of a description is no answer
        if (words.Count == 0 || (unknown && words.Any(w => !w.Strong)))
        {
            return [];
        }

        var hits = Collect(families, words, words.Count);
        if (hits.Count == 0 && words.Count >= 3)
        {
            // a long question that no template answers completely: the ones that fit all words but one
            hits = Collect(families, words, words.Count - 1);
        }

        var ranked = hits.OrderByDescending(h => h.Score).ToList();
        return [.. ranked.TakeWhile(h => h.Score >= ranked[0].Score * Cut)];
    }

    /// <summary>A word of the question over all families: what it is worth per variant, whether the name of the family has it, its weight, and whether it stands in more than a description.</summary>
    private sealed record Word(double[][] Scores, bool[] InName, double Weight, bool Strong);

    private static List<Hit> Collect(IReadOnlyList<TemplateFamilyRow> families, List<Word> words, int needed)
    {
        var hits = new List<Hit>();
        for (var f = 0; f < families.Count; f++)
        {
            var count = families[f].Variants.Count;
            if (words.Count(w => w.Scores[f].Any(s => s > 0)) < needed)
            {
                continue;
            }

            var variants = new double[count];
            var own = new double[count];
            var share = 0.0;
            foreach (var word in words)
            {
                var scores = word.Scores[f];
                var best = scores.Max();
                share += (double)scores.Count(s => s > 0) / count / words.Count;
                for (var v = 0; v < count; v++)
                {
                    // a word that only a sister variant has ("Einladung Poster" of a family with both) still says something about the family
                    variants[v] += word.Weight * (scores[v] > 0 ? scores[v] : best * 0.5);
                    own[v] += word.InName[f] ? 0 : word.Weight * scores[v];
                }
            }

            // a family is about the word when all its variants have it, less so when it is the colour of one of fifteen
            hits.Add(new Hit(families[f], variants.Max() * (0.7 + (0.3 * share)), own));
        }

        return hits;
    }
}
