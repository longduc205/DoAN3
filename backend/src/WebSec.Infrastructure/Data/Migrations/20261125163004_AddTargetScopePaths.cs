using System;
using System.Collections.Generic;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace WebSec.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddTargetScopePaths : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<List<string>>(
                name: "allowed_paths",
                table: "targets",
                type: "text[]",
                nullable: false,
                defaultValueSql: "ARRAY['/']::text[]");

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "authorized_at",
                table: "targets",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "authorized_by_id",
                table: "targets",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<List<string>>(
                name: "excluded_paths",
                table: "targets",
                type: "text[]",
                nullable: false,
                defaultValueSql: "ARRAY[]::text[]");

            migrationBuilder.AddColumn<string>(
                name: "notes",
                table: "targets",
                type: "character varying(2000)",
                maxLength: 2000,
                nullable: true);

            // Already-authorized targets: best-known confirmer is whoever last saved the row.
            migrationBuilder.Sql(
                "UPDATE targets SET authorized_by_id = COALESCE(updated_by, created_by), authorized_at = COALESCE(updated_date, created_date) WHERE is_authorized;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "allowed_paths",
                table: "targets");

            migrationBuilder.DropColumn(
                name: "authorized_at",
                table: "targets");

            migrationBuilder.DropColumn(
                name: "authorized_by_id",
                table: "targets");

            migrationBuilder.DropColumn(
                name: "excluded_paths",
                table: "targets");

            migrationBuilder.DropColumn(
                name: "notes",
                table: "targets");
        }
    }
}
