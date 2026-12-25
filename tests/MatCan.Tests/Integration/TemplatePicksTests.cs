using System.Text.Json;
using MatCan.Core.Documents;
using MatCan.Data;
using MatCan.Logic;
using MatCan.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MatCan.Tests.Integration;

/// <summary>The hand-picked row of templates on the start page (<see cref="TemplatePicks"/>), without a database: every key is a file of the library, every month has its twelve.</summary>
public sealed class TemplatePicksFileTests
{
    private sealed record Pick(string Key, string Family, string Occasion, string Format);

    private static Pick Read(string slug)
    {
        using var json = JsonDocument.Parse(TemplateSeeder.Read(slug)!);
        string Text(string name) => json.RootElement.GetProperty(name).GetString()!;
        return new Pick(slug, Text("family"), Text("occasion"), Text("formatKey"));
    }

    [Fact]
    public void Every_key_is_a_template_of_the_library_and_none_is_for_a_bereavement()
    {
        var slugs = TemplateSeeder.Slugs().ToHashSet(StringComparer.Ordinal);
        var keys = Enumerable.Range(1, 12).SelectMany(TemplatePicks.ForMonth).Concat(TemplatePicks.Always).Distinct().ToList();
        Assert.All(keys, key => Assert.True(slugs.Contains(key), key + " is no file of Demo/templates"));
        Assert.All(keys, key => Assert.NotEqual(TemplatePicks.NeverOccasion, Read(key).Occasion));
        Assert.Contains(TemplatePicks.NeverOccasion, TemplateMeta.Occasions);
        Assert.Equal(TemplatePicks.Always.Count, TemplatePicks.Always.Distinct().Count());
        Assert.True(TemplatePicks.Always.Count >= TemplatePicks.Shown);
    }

    [Theory]
    [InlineData(1, "neujahrskarte", "fasching-karneval")]
    [InlineData(2, "fasching-karneval", "valentinstag-karte")]
    [InlineData(3, "osterkarte", "flyer-osterbasar")]
    [InlineData(4, "osterkarte", "muttertagskarte")]
    [InlineData(5, "muttertagskarte", "hochzeit-save-the-date")]
    [InlineData(6, "sommerfest", "grillfest")]
    [InlineData(7, "sommerfest", "grill-und-chill")]
    [InlineData(8, "einschulung", "sommerfest")]
    [InlineData(9, "einschulung", "flyer-oktoberfest")]
    [InlineData(10, "halloween-party", "weinprobe")]
    [InlineData(11, "weihnachtskarte", "flyer-laternenumzug")]
    [InlineData(12, "weihnachtskarte", "silvester-party")]
    public void Every_month_has_twelve_with_its_season_in_front_and_variety_side_by_side(int month, string first, string second)
    {
        var picks = TemplatePicks.ForMonth(month).Select(Read).ToList();
        Assert.Equal(TemplatePicks.Shown, picks.Count);
        Assert.Equal(12, picks.Select(p => p.Key).Distinct().Count());
        // the season is what is seen without swiping
        Assert.Contains(first, picks.Take(6).Select(p => p.Family));
        Assert.Contains(second, picks.Take(6).Select(p => p.Family));
        // mixed: never the same kind next to each other, no kind more than twice, at least five formats
        Assert.All(picks.Zip(picks.Skip(1)), pair => Assert.NotEqual(pair.First.Family, pair.Second.Family));
        Assert.All(picks.GroupBy(p => p.Family), g => Assert.True(g.Count() <= 2, g.Key));
        Assert.True(picks.Select(p => p.Format).Distinct().Count() >= 5, "month " + month);
    }
}

/// <summary>The same row from the database: the order of the month, what steps in for a deleted template, and the start page and the system page that show it and the numbers.</summary>
[Collection("app")]
public sealed class TemplatePicksTests(AppTests.AppFactory factory) : PlatformTestBase(factory)
{
    [Fact]
    public async Task The_row_follows_the_month_and_fills_the_gap_of_a_deleted_template()
    {
        if (!Enabled)
        {
            return;
        }

        var december = new DateTime(2026, 12, 24, 0, 0, 0, DateTimeKind.Utc);
        await As(Role.Designer, async biz =>
        {
            var row = await TemplatePicks.RowAsync(biz, TemplatePicks.Shown, december);
            Assert.Equal(TemplatePicks.ForMonth(12), row.Select(t => t.TemplateKey));
            Assert.All(row, t => Assert.True(t.IsTemplate));
            Assert.Equal(3, row[0].Variants);
            var july = await TemplatePicks.RowAsync(biz, 4, new DateTime(2027, 7, 1, 0, 0, 0, DateTimeKind.Utc));
            Assert.Equal(TemplatePicks.ForMonth(7).Take(4), july.Select(t => t.TemplateKey));
            // more than a month has: the ones for every season, then the rest of the library, but never a card for a bereavement
            var many = await TemplatePicks.RowAsync(biz, 100, december);
            Assert.Equal(100, many.Select(t => t.Id).Distinct().Count());
            Assert.DoesNotContain(many, t => t.TemplateOccasion == TemplatePicks.NeverOccasion);
        });

        var gone = TemplatePicks.ForMonth(12)[1];
        var id = await Db(db => db.Design.Where(d => d.TemplateKey == gone).Select(d => d.Id).FirstAsync());
        try
        {
            await Db(db => db.Design.Where(d => d.Id == id).ExecuteUpdateAsync(s => s.SetProperty(d => d.UpdateState, UpdateState.Deleted)));
            await As(Role.Designer, async biz =>
            {
                var row = await TemplatePicks.RowAsync(biz, TemplatePicks.Shown, december);
                Assert.Equal(TemplatePicks.Shown, row.Count);
                Assert.Equal(TemplatePicks.ForMonth(12).Where(k => k != gone), row.Take(11).Select(t => t.TemplateKey));
                Assert.Equal(TemplatePicks.Always.First(k => !TemplatePicks.ForMonth(12).Contains(k)), row[11].TemplateKey);
            });
        }
        finally
        {
            await Db(db => db.Design.IgnoreQueryFilters().Where(d => d.Id == id).ExecuteUpdateAsync(s => s.SetProperty(d => d.UpdateState, UpdateState.Created)));
        }
    }

    [Fact]
    public async Task The_start_page_shows_what_was_used_last_only_when_there_is_something_and_no_key_figures()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        Factory.Services.GetRequiredService<SetupState>().Reset();
        using var client = await SignInAsync(await UserAsync(Role.Designer));
        var page = await client.GetStringAsync("/");
        Assert.DoesNotContain("id=\"start-recent\"", page);
        Assert.Contains("data-start-templates", page);
        Assert.Contains("data-format=\"instagram-post\"", page);
        Assert.DoesNotContain("dt-facts", page);
        Assert.DoesNotContain(">Suchen</span>", page);

        // a click on a format alone is nothing "used last"; a design somebody named is
        await As(Role.Designer, biz => DesignLogic.CreateFromFormatAsync(biz, "a5-portrait", null, null, null, null, blank: true));
        Assert.DoesNotContain("id=\"start-recent\"", await client.GetStringAsync("/"));
        await As(Role.Designer, biz => DesignLogic.CreateFromFormatAsync(biz, "a5-portrait", null, null, null, "Sommerfest"));
        page = await client.GetStringAsync("/");
        Assert.Contains("id=\"start-recent\"", page);
        Assert.True(page.IndexOf("id=\"start-formats\"", StringComparison.Ordinal) < page.IndexOf("id=\"start-recent\"", StringComparison.Ordinal));
        Assert.True(page.IndexOf("id=\"start-recent\"", StringComparison.Ordinal) < page.IndexOf("id=\"start-templates\"", StringComparison.Ordinal));
    }

    [Fact]
    public async Task The_system_page_has_the_numbers_of_the_whole_installation()
    {
        if (!Enabled)
        {
            return;
        }

        var before = await As(Role.Admin, SystemLogic.FactsAsync);
        await As(Role.Designer, async biz =>
        {
            await DesignLogic.CreateFromFormatAsync(biz, "a5-portrait", null, null, null, "Zählt");
            await DesignLogic.CreateFromFormatAsync(biz, "a5-portrait", null, null, null, null, blank: true);
        });
        var after = await As(Role.Admin, SystemLogic.FactsAsync);
        Assert.Equal(before.Designs + 1, after.Designs);
        Assert.Equal(before.Templates, after.Templates);
        Assert.True(after is { Templates: > 300, Assets: > 500, Fonts: > 30, Users: > 0 });
        Assert.StartsWith("PostgreSQL", after.Database);
    }
}
