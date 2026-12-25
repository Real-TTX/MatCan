using System.Text.RegularExpressions;
using MatCan.Tests.Core;

namespace MatCan.Tests.Web;

/// <summary>
/// The owner's rule for texts in the app: one short sentence that says what to do, no explaining paragraphs. A hint, a line under a heading or a sentence of a page that grows past
/// <see cref="Limit"/> characters is reported here, so it is shortened when it is written and not in the next review. The administration is left out: its settings need more words.
/// </summary>
public partial class ShortTextTests
{
    private const int Limit = 120;

    [GeneratedRegex("(?:hint|intro|sub|lead)=\"([^\"]+)\"")]
    private static partial Regex Attributes();

    /// <summary>The text of one element on one line, without markup and without Razor in it (a sentence with values in it is measured by its fixed parts).</summary>
    [GeneratedRegex(">([^<>@{}]+)<")]
    private static partial Regex Sentences();

    /// <summary>The panels of the editor: a paragraph is made with <c>text: '...'</c> or handed over as the last argument of a helper, always as one German string.</summary>
    [GeneratedRegex("'([A-ZÄÖÜ„](?:[^'\\\\]|\\\\.){0,600}[.!?])'")]
    private static partial Regex ScriptStrings();

    [Fact]
    public void No_page_outside_the_administration_explains_in_paragraphs()
    {
        var pages = System.IO.Path.Combine(System.IO.Path.GetDirectoryName(RepoFiles.WwwRoot())!, "Pages");
        var tooLong = new List<string>();
        foreach (var file in Directory.EnumerateFiles(pages, "*.cshtml", SearchOption.AllDirectories))
        {
            var name = System.IO.Path.GetRelativePath(pages, file).Replace('\\', '/');
            if (name.StartsWith("Admin/", StringComparison.Ordinal) || name.StartsWith("Setup", StringComparison.Ordinal) || name.StartsWith("About", StringComparison.Ordinal))
            {
                continue;
            }

            var text = File.ReadAllText(file);
            tooLong.AddRange(Attributes().Matches(text).Concat(Sentences().Matches(text)).Select(m => Regex.Replace(m.Groups[1].Value, "\\s+", " ").Trim())
                .Where(t => t.Length > Limit).Select(t => $"{name} ({t.Length}): {t}"));
        }

        Assert.True(tooLong.Count == 0, string.Join(Environment.NewLine, tooLong));
    }

    [Fact]
    public void No_panel_of_the_editor_explains_in_paragraphs()
    {
        var scripts = System.IO.Path.Combine(RepoFiles.WwwRoot(), "js");
        var tooLong = Directory.EnumerateFiles(scripts, "designer*.js").SelectMany(file => ScriptStrings().Matches(File.ReadAllText(file)).Select(m => m.Groups[1].Value)
            .Where(t => t.Length > Limit && t.Contains(' ')).Select(t => $"{System.IO.Path.GetFileName(file)} ({t.Length}): {t}")).ToList();
        Assert.True(tooLong.Count == 0, string.Join(Environment.NewLine, tooLong));
    }
}
