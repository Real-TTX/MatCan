using System.Text.Json;
using MatCan.Core.Data;
using MatCan.Core.Documents;
using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.Services;
using MatCan.Tests.Core;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace MatCan.Tests.Integration;

/// <summary>The file of the demo (<c>src/MatCan/Demo/kaesetheke.json</c>): valid on its own; the template is seeded once into a new database as a system template, the list and the job once into the personal area of the first administrator.</summary>
[Collection("app")]
public sealed class DemoTests(AppTests.AppFactory factory) : PlatformTestBase(factory)
{
    private static string DemoFile()
    {
        var wwwroot = RepoFiles.WwwRoot();
        return Path.Combine(Path.GetDirectoryName(wwwroot)!, "Demo", "kaesetheke.json");
    }

    private static JsonElement Root(out JsonDocument keep)
    {
        keep = JsonDocument.Parse(File.ReadAllText(DemoFile()));
        return keep.RootElement;
    }

    [Fact]
    public void The_demo_document_is_valid_without_a_single_correction_and_the_rows_fit_its_fields()
    {
        var root = Root(out var keep);
        using (keep)
        {
            var result = DocumentValidator.Validate(root.GetProperty("document").GetRawText());
            Assert.True(result.Ok, result.Error);
            Assert.Empty(result.Warnings);
            var document = result.Document!;
            Assert.Equal((150d, 100d, "mm"), (document.Width, document.Height, document.Unit));

            var keys = document.Fields.Select(f => f.Key).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var rows = root.GetProperty("rows").EnumerateArray().ToList();
            Assert.Equal(6, rows.Count);
            foreach (var row in rows)
            {
                Assert.All(row.EnumerateObject(), p => Assert.Contains(p.Name, keys));
            }

            Assert.Contains(rows, r => r.GetProperty("Gereift").GetString() == "" && r.GetProperty("Fett").GetString() == "");
            Assert.Contains(rows, r => r.GetProperty("Name").GetString() == "Holunderblüte" && r.GetProperty("Ort").GetString() == "Musterhausen");
        }
    }

    [Fact]
    public void Every_picture_of_the_demo_is_a_built_in_medium_and_every_font_a_built_in_font()
    {
        var root = Root(out var keep);
        using (keep)
        {
            var builtin = JsonDocument.Parse(File.ReadAllText(Path.Combine(RepoFiles.WwwRoot(), "builtin", "builtin.json"))).RootElement.EnumerateArray()
                .Select(a => a.GetProperty("key").GetString()!).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var fonts = JsonDocument.Parse(File.ReadAllText(Path.Combine(RepoFiles.WwwRoot(), "fonts", "fonts.json"))).RootElement.EnumerateArray()
                .Select(f => f.GetProperty("family").GetString()!).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var document = DocumentValidator.Parse(root.GetProperty("document").GetRawText())!;

            var used = Placeholders.AssetKeys(document).Concat(document.Fields.Where(f => f.Type == "image").Select(f => f.Sample))
                .Concat(root.GetProperty("rows").EnumerateArray().SelectMany(r => r.EnumerateObject()).Where(p => p.Name is "Land" or "Icon1" or "Icon2" or "Icon3").Select(p => p.Value.GetString()!))
                .Where(k => k.Length > 0);
            Assert.All(used, key => Assert.Contains(key, builtin));
            Assert.All(Placeholders.FontFamilies(document), family => Assert.Contains(family, fonts));
        }
    }

    [Fact]
    public void The_name_keeps_its_margin_to_the_border_and_the_price_sits_left_of_the_euro_sign()
    {
        var root = Root(out var keep);
        using (keep)
        {
            var document = DocumentValidator.Parse(root.GetProperty("document").GetRawText())!;
            T Find<T>(string name) where T : DesignElement => document.Pages[0].Elements.OfType<T>().Single(e => e.Name == name);
            var name = Find<TextElement>("Name");
            Assert.True(name.X >= 4 && document.Width - (name.X + name.W) >= 4, "the name box needs 4 mm on both sides");
            Assert.Equal("bottom", name.Valign);
            var price = Find<TextElement>("Preis");
            var euro = Find<TextElement>("Euro");
            var unit = Find<TextElement>("Einheit");
            Assert.Equal("right", price.Align);
            Assert.True(price.X + price.W < euro.X, "the price box ends before the euro sign");
            Assert.True(price.X + price.W < unit.X, "the price box ends before the unit");
            var region = Find<TextElement>("Region");
            Assert.True(region.Y > name.Y + name.H, "the region sits below the name box, out of reach of its descenders");
            var logoLeft = Find<TextElement>("Logo: Wiesen");
            var logoRight = Find<TextElement>("Logo: Grund");
            Assert.Equal("right", logoLeft.Align);
            Assert.Equal("left", logoRight.Align);
            Assert.True(logoLeft.X + logoLeft.W < logoRight.X + 0.5, "the two words of the logo meet at one place");
        }
    }

    [Fact]
    public async Task A_new_database_gets_the_demo_template_for_everybody_and_the_list_and_the_job_for_the_first_administrator_once()
    {
        if (!Enabled)
        {
            return;
        }

        // at start-up: the template is a system template (no area): everybody may view it, nobody owns it (a copy that another test made of it has the same name and an area)
        var design = await Db(db => db.Design.SingleAsync(x => x.Name == "Käsetheke – Preisschild" && x.SpaceId == null));
        Assert.True(design.IsTemplate);
        Assert.Null(design.SpaceId);
        Assert.Equal("Etiketten", design.Category);
        Assert.Equal((150d, 100d, "mm"), (design.Width, design.Height, design.Unit));
        Assert.Equal(1, await Db(db => db.Setting.CountAsync(s => s.Key == DemoSeeder.Marker)));
        await As(Role.Stranger, async biz => Assert.Contains(await DesignLogic.TemplatesAsync(biz), t => t.Id == design.Id));

        // the list and the job are not there before somebody signs up: they come with the first administrator
        var owner = await NewUserAsync(Factory, "demo-owner");
        await Db(async db =>
        {
            await db.Setting.Where(s => s.Key == DemoSeeder.PersonalMarker).ExecuteDeleteAsync();
            await DemoSeeder.SeedPersonalAsync(db, await db.User.FirstAsync(u => u.Id == owner), NullLogger.Instance);
        });
        var (list, rows, job, sheetKey, personal) = await AsUser(owner, async biz =>
        {
            var space = await biz.PersonalSpaceIdAsync();
            var l = await biz.Db.DataList.Include(x => x.Rows).SingleAsync(x => x.Name == "Käsetheke (Beispiel)" && x.SpaceId == space);
            var j = await biz.Db.OutputJob.Include(x => x.SheetLayout).SingleAsync(x => x.Name == "Käsetheke – A4 mit 4 Etiketten" && x.SpaceId == space);
            return (l, l.Rows.Count, j, j.SheetLayout?.BuiltInKey, space);
        });
        Assert.Equal(personal, list.SpaceId);
        Assert.Equal(6, rows);
        Assert.Contains(ColumnDefs.Parse(list.ColumnsJson), c => c.Key == "Preis" && c.Type == "price");
        Assert.Equal((OutputMode.Sheet, OutputScale.Fit, "a4-2x2-a6"), (job.Mode, job.Scale, sheetKey));
        Assert.Equal(design.Id, job.DesignId);
        Assert.Equal(list.Id, job.DataListId);

        // nobody else sees them, and the output can be run by the owner
        await As(Role.Stranger, async biz => Assert.DoesNotContain(await DataListLogic.Query(biz).ToListAsync(), l => l.Id == list.Id));
        var payload = await AsUser(owner, biz => OutputLogic.PayloadAsync(biz, job.Id));
        Assert.Equal(6, payload.Labels.Count);

        // the next call adds nothing, and what the person deleted does not come back
        await Db(async db => await DemoSeeder.SeedPersonalAsync(db, await db.User.FirstAsync(u => u.Id == owner), NullLogger.Instance));
        await AsUser(owner, biz => OutputLogic.DeleteAsync(biz, job.Id));
        await AsUser(owner, biz => DataListLogic.DeleteAsync(biz, list.Id));
        await Db(async db => await DemoSeeder.SeedPersonalAsync(db, await db.User.FirstAsync(u => u.Id == owner), NullLogger.Instance));
        var (lists, jobs) = await AsUser(owner, async biz => (await DataListLogic.Query(biz).CountAsync(x => x.Name == "Käsetheke (Beispiel)"), await OutputLogic.Query(biz).CountAsync(x => x.Name == "Käsetheke – A4 mit 4 Etiketten")));
        Assert.Equal((0, 0), (lists, jobs));
    }

    [Fact]
    public async Task The_label_of_a_database_that_was_seeded_with_an_earlier_version_stays_as_it_is()
    {
        if (!Enabled)
        {
            return;
        }

        // the start of the app with a newer file of the demo: the design, which nobody edited (revision 1), keeps the words it was seeded with
        var now = await Db(db => db.Design.Where(d => d.Name == DemoSeeder.DesignName() && d.SpaceId == null).Select(d => new { d.Id, d.DocumentJson }).SingleAsync());
        Assert.Contains("GRUND", now.DocumentJson);
        var earlier = now.DocumentJson.Replace("\"GRUND\"", "\"FRUEHER\"");
        await Db(db => db.Design.Where(d => d.Id == now.Id).ExecuteUpdateAsync(s => s.SetProperty(d => d.DocumentJson, earlier)));
        try
        {
            await DemoSeeder.SeedAsync(Factory.Services, NullLogger.Instance);
            await TemplateSeeder.SeedAsync(Factory.Services, NullLogger.Instance);
            var after = await Db(db => db.Design.Where(d => d.Name == DemoSeeder.DesignName() && d.SpaceId == null).Select(d => new { d.Id, d.Revision, d.DocumentJson }).SingleAsync());
            Assert.Equal((now.Id, 1), (after.Id, after.Revision));
            Assert.Contains("FRUEHER", after.DocumentJson);
        }
        finally
        {
            await Db(db => db.Design.Where(d => d.Id == now.Id).ExecuteUpdateAsync(s => s.SetProperty(d => d.DocumentJson, now.DocumentJson)));
        }
    }
}
