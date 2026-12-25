using MatCan.Data.Entities;
using MatCan.Logic;

namespace MatCan.Tests.Integration;

/// <summary>
/// The coloured drawings of the panel "Elemente" out of a real database: only what ships with the app, one row per drawing. The ranking itself is tested without a database (MotifSearchTests).
/// Runs when MATCAN_TEST_DB names a server; returns at once otherwise.
/// </summary>
[Collection("app")]
public sealed class MotifTests(AppTests.AppFactory factory) : PlatformTestBase(factory)
{
    [Fact]
    public async Task The_panel_gets_the_drawings_of_the_app_page_by_page()
    {
        if (!Enabled)
        {
            return;
        }

        var all = await As(Role.Designer, biz => AssetMotifs.OfCategoryAsync(biz, MotifSearch.Category));
        Assert.True(all.Count > 300, all.Count + " motifs");
        Assert.All(all, m => Assert.StartsWith("deko-", m.Key));
        Assert.Equal(all.Count, all.Select(m => m.Key).Distinct().Count());
        Assert.Empty(await As(Role.Designer, biz => AssetMotifs.OfCategoryAsync(biz, "Gibt es nicht")));

        var first = await As(Role.Designer, biz => MotifSearch.PageAsync(biz, null, null, 0, 12));
        var second = await As(Role.Designer, biz => MotifSearch.PageAsync(biz, null, null, 12, 12));
        Assert.Equal(all.Count, first.Total);
        Assert.Equal(12, first.Motifs.Count);
        Assert.Empty(first.Motifs.Select(m => m.Key).Intersect(second.Motifs.Select(m => m.Key)));
        Assert.Contains("torte", (await As(Role.Designer, biz => MotifSearch.PageAsync(biz, "torte", null, 0, 5))).Motifs[0].Name, StringComparison.OrdinalIgnoreCase);
        Assert.All((await As(Role.Designer, biz => MotifSearch.PageAsync(biz, null, "Rahmen", 0, 50))).Motifs, m => Assert.Equal("Rahmen", m.Group));
    }
}
