using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MatCan.Data.Migrations
{
    /// <inheritdoc />
    public partial class BlankDesigns : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "IsBlank",
                table: "Design",
                type: "boolean",
                nullable: false,
                defaultValue: false);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "IsBlank",
                table: "Design");
        }
    }
}
