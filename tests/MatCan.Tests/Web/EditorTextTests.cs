using System.Text.RegularExpressions;
using MatCan.Tests.Core;

namespace MatCan.Tests.Web;

/// <summary>
/// The editor speaks English in the window of a program (docs/HOST.md). The German text is the key: <c>say('…')</c> in the scripts, the words of the two pages a program shows, and the words that are
/// different in a program. A text without its English one, or with other placeholders, is reported here; <c>node tools/texts.js</c> says the same faster.
/// </summary>
public partial class EditorTextTests
{
    private const string Text = @"'((?:[^'\\\r\n]|\\.)*)'";

    [GeneratedRegex(@"\bsay\(" + Text)]
    private static partial Regex Said();
    [GeneratedRegex(@"\bsay\.of\(" + Text + @",\s*" + Text)]
    private static partial Regex SaidOf();
    [GeneratedRegex(Text + @":\s*" + Text)]
    private static partial Regex Entries();
    [GeneratedRegex(@"\{\d+\}")]
    private static partial Regex Holes();
    [GeneratedRegex("(?:title|aria-label|placeholder|data-dlg-[a-z]+|data-msg-[a-z]+|data-copied)=\"([^\"@]+)\"|>([^<>@{}]*\\p{L}{2}[^<>@{}]*)<")]
    private static partial Regex Markup();
    [GeneratedRegex(@"@\*.*?\*@", RegexOptions.Singleline)]
    private static partial Regex Comments();

    private static readonly string Scripts = System.IO.Path.Combine(RepoFiles.WwwRoot(), "js");
    private static readonly string Pages = System.IO.Path.Combine(System.IO.Path.GetDirectoryName(RepoFiles.WwwRoot())!, "Pages");

    private static string Plain(string text) => text.Replace("\\'", "'").Replace("\\\\", "\\").Replace("\\n", "\n");

    private static Dictionary<string, string> Table(string text)
    {
        var table = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (Match entry in Entries().Matches(text)) table[Plain(entry.Groups[1].Value)] = Plain(entry.Groups[2].Value);
        return table;
    }

    private static Dictionary<string, string> English() => Table(File.ReadAllText(System.IO.Path.Combine(Scripts, "dt-text.en.js")));

    private static string HolesOf(string text) => string.Join(' ', Holes().Matches(text).Select(m => m.Value).Distinct().Order(StringComparer.Ordinal));

    [Fact]
    public void Every_text_of_the_scripts_has_an_English_one()
    {
        var english = English();
        var missing = new List<string>();
        foreach (var file in Directory.EnumerateFiles(Scripts, "*.js").Where(f => !System.IO.Path.GetFileName(f).StartsWith("dt-text", StringComparison.Ordinal)))
        {
            var source = File.ReadAllText(file);
            // pages with a function of their own of that name; no program shows them
            if (source.Contains("function say(", StringComparison.Ordinal) || source.Contains("var say = ", StringComparison.Ordinal)) continue;
            missing.AddRange(Said().Matches(source).Select(m => Plain(m.Groups[1].Value)).Concat(SaidOf().Matches(source).Select(m => $"{Plain(m.Groups[1].Value)}:{Plain(m.Groups[2].Value)}"))
                .Where(key => !english.ContainsKey(key)).Select(key => $"{System.IO.Path.GetFileName(file)}: {key}"));
        }

        Assert.True(missing.Count == 0, string.Join(Environment.NewLine, missing));
        Assert.True(english.Count > 1300, $"only {english.Count} texts were read");
    }

    [Fact]
    public void Every_word_of_the_pages_a_program_shows_has_an_English_one()
    {
        var english = English();
        var missing = new[] { "Designs/Designer.cshtml", "Outputs/_RunBody.cshtml" }.SelectMany(page => Markup().Matches(Comments().Replace(File.ReadAllText(System.IO.Path.Combine(Pages, page)), ""))
            .Select(m => (m.Groups[1].Success ? m.Groups[1] : m.Groups[2]).Value.Trim()).Where(text => text.Any(char.IsLetter) && !english.ContainsKey(text)).Select(text => $"{page}: {text}")).ToList();
        Assert.True(missing.Count == 0, string.Join(Environment.NewLine, missing));
    }

    [Fact]
    public void The_words_of_a_program_exist_in_both_languages()
    {
        var parts = File.ReadAllText(System.IO.Path.Combine(Scripts, "dt-text.program.js")).Split("DtText.add('en'");
        Assert.Equal(2, parts.Length);
        var (german, english, all) = (Table(parts[0]), Table(parts[1]), English());
        Assert.Equal(german.Keys.Order(StringComparer.Ordinal), english.Keys.Order(StringComparer.Ordinal));
        Assert.Equal([], german.Keys.Where(key => !all.ContainsKey(key)));
        // nobody uploads or downloads anything there
        Assert.Equal([], all.Keys.Except(german.Keys).Where(key => key.Contains("ochladen") || key.Contains("ochgeladen") || key.Contains("erunterladen") || key.Contains("Upload")).Where(key => !Elsewhere.Contains(key)));
        Assert.Equal([], german.Values.Where(text => text.Contains("ochladen") || text.Contains("erunterladen") || text.Contains("Upload")));
        Assert.Equal([], english.Values.Where(text => text.Contains("pload") || text.Contains("ownload")));
    }

    /// <summary>What a program never shows, or where the word is right: a link to a design lets others download it.</summary>
    private static readonly string[] Elsewhere = ["Herunterladen erlauben", "Herunterladen: PNG, JPG, SVG oder PDF"];

    [Fact]
    public void A_translation_has_the_placeholders_of_its_text()
    {
        var program = File.ReadAllText(System.IO.Path.Combine(Scripts, "dt-text.program.js"));
        Assert.Empty(English().Concat(Table(program)).Where(entry => HolesOf(entry.Key) != HolesOf(entry.Value)).Select(entry => entry.Key));
    }
}
