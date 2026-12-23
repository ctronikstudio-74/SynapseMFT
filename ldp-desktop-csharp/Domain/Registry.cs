using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using LDPDesktop.Models;

namespace LDPDesktop.Domain
{
    public static class Registry
    {
        private static readonly (string Kind, Regex Re)[] Patterns =
        {
            ("IBAN", new Regex(@"\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b", RegexOptions.IgnoreCase)),
            ("PAN", new Regex(@"\b(?:\d[ -]*?){13,19}\b")),
            ("EMAIL", new Regex(@"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", RegexOptions.IgnoreCase)),
            ("CF", new Regex(@"\b[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]\b", RegexOptions.IgnoreCase)),
            ("HEALTH", new Regex(@"\b(paziente|diagnosi|cartella clinica|hipaa|medical record)\b", RegexOptions.IgnoreCase)),
            ("SECRET", new Regex(@"\b(password|secret|private[_-]?key|pin)\b", RegexOptions.IgnoreCase))
        };

        public static List<string> DetectSensitive(VirtualFile file)
        {
            var text = $"{file.Name} {file.Path} {file.Payload} {file.Classification}";
            var kinds = Patterns.Where(p => p.Re.IsMatch(text)).Select(p => p.Kind).ToList();
            if (file.Classification is "Confidential" or "Restricted" or "Secret" && !kinds.Contains("CLASSIFIED"))
                kinds.Add("CLASSIFIED");
            return kinds;
        }

        public static void Catalog(SuiteState state)
        {
            var now = DateTime.UtcNow.ToString("o");
            state.Registry = state.Files.Where(f => f.Type == "file").Select(file =>
            {
                var kinds = DetectSensitive(file);
                return new RegistryEntry
                {
                    Id = "reg-" + file.Id,
                    FileId = file.Id,
                    NodeId = file.NodeId,
                    Name = file.Name,
                    Path = file.Path,
                    Checksum = file.Checksum,
                    Classification = file.Classification,
                    Size = file.Size,
                    Modified = file.Modified,
                    Sensitive = kinds.Count > 0,
                    SensitiveKinds = kinds,
                    CatalogedAt = now
                };
            }).ToList();
        }

        public static List<RegistryEntry> Search(SuiteState state, string query)
        {
            if (state.Registry.Count == 0) Catalog(state);
            var q = (query ?? "").Trim().ToLowerInvariant();
            if (q.Length == 0) return state.Registry;
            return state.Registry.Where(row =>
                string.Join(" ", new[] { row.Name, row.Path, row.Checksum, row.Classification, row.NodeId }.Concat(row.SensitiveKinds))
                    .ToLowerInvariant().Contains(q)).ToList();
        }
    }
}
