using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using LDPDesktop.Domain;
using LDPDesktop.Models;
using Newtonsoft.Json;

namespace LDPDesktop.Services
{
    public class SuiteStore
    {
        private readonly string _dir;
        private readonly string _securePath;
        private readonly string _legacyPath;

        public SuiteStore()
        {
            _dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "LDPDesktop");
            Directory.CreateDirectory(_dir);
            _securePath = Path.Combine(_dir, "suite-state.bin");
            _legacyPath = Path.Combine(_dir, "suite-state.json");
        }

        public SuiteState Load()
        {
            try
            {
                if (File.Exists(_securePath))
                {
                    var protectedBytes = File.ReadAllBytes(_securePath);
                    var json = Encoding.UTF8.GetString(ProtectedData.Unprotect(protectedBytes, Entropy(), DataProtectionScope.CurrentUser));
                    var state = JsonConvert.DeserializeObject<SuiteState>(json);
                    if (state != null) return Hydrate(state);
                }
                if (File.Exists(_legacyPath))
                {
                    var state = JsonConvert.DeserializeObject<SuiteState>(File.ReadAllText(_legacyPath));
                    if (state != null) return Hydrate(state);
                }
            }
            catch
            {
                // fallback to template
            }
            return Templates.Apply("bank-correspondent");
        }

        public void Save(SuiteState state)
        {
            var json = JsonConvert.SerializeObject(state, Formatting.None);
            var protectedBytes = ProtectedData.Protect(Encoding.UTF8.GetBytes(json), Entropy(), DataProtectionScope.CurrentUser);
            File.WriteAllBytes(_securePath, protectedBytes);
            if (File.Exists(_legacyPath)) File.Delete(_legacyPath);
        }

        public void Reset()
        {
            if (File.Exists(_securePath)) File.Delete(_securePath);
            if (File.Exists(_legacyPath)) File.Delete(_legacyPath);
        }

        private static SuiteState Hydrate(SuiteState state)
        {
            if (state.Files.Any(f => f.Type == "file" && string.IsNullOrEmpty(f.Payload)))
                return Templates.Apply(string.IsNullOrEmpty(state.UseCaseId) ? "bank-correspondent" : state.UseCaseId);
            return Governance.EnsureCommercialState(state);
        }

        private static byte[] Entropy() => SHA256.HashData(Encoding.UTF8.GetBytes("synapse-mft-suite-store-v2"));
    }
}
