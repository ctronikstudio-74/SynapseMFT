using System.Collections.Generic;
using LDPDesktop.Models;

namespace LDPDesktop.Domain
{
    public static class Templates
    {
        public static List<UseCaseTemplate> UseCases { get; } = new()
        {
            new UseCaseTemplate
            {
                Id = "bank-correspondent",
                Title = "Interbank network",
                Sector = "Banks",
                Summary = "Bank core, DMZ gateway, correspondent banks, legal archive, and DR site. Settlement files, statements, supervisory reports.",
                Flows = new List<string>
                {
                    "End-of-day settlement from the core to correspondents",
                    "Reports to the supervisory authority with four-eyes",
                    "DR replica and legal archive with 10-year retention",
                    "Store-and-forward if a correspondent is offline",
                    "Kill switch on a compromised node and job quarantine"
                }
            },
            new UseCaseTemplate
            {
                Id = "auto-dealer",
                Title = "Multinational dealer network",
                Sector = "Automotive",
                Summary = "OEM, regional hubs, dealers. Price lists, VINs, recall campaigns, parts catalogs, warranty claims.",
                Flows = new List<string>
                {
                    "Price-list broadcast from OEM to hubs and fan-out to dealers",
                    "Fan-in of warranty claims from dealers to headquarters",
                    "Firmware and technical bulletin distribution",
                    "Time window outside workshop hours",
                    "Mandatory ghost on VIN and recall files"
                }
            },
            new UseCaseTemplate
            {
                Id = "agency-branches",
                Title = "Agency and branch network",
                Sector = "Large agencies",
                Summary = "Headquarters, areas, branches. Contracts, identity documents, daily reports, circulars.",
                Flows = new List<string>
                {
                    "Circulars from headquarters to branches",
                    "Collection of end-of-day reports",
                    "Restricted document exchange with approval",
                    "Legal hold on a branch under inspection",
                    "Business-day calendar"
                }
            },
            new UseCaseTemplate
            {
                Id = "custom",
                Title = "Free network",
                Sector = "Generic",
                Summary = "Two starting LDP nodes. The operator defines roles, links, policy, and jobs.",
                Flows = new List<string> { "Point-to-point transfer", "Free scheduling", "Ghost and encryption policy per node" }
            }
        };

        public static SuiteState Apply(string id) => Governance.EnsureCommercialState(id switch
        {
            "bank-correspondent" => BankNetwork(),
            "auto-dealer" => DealerNetwork(),
            "agency-branches" => AgencyNetwork(),
            _ => CustomNetwork()
        });

        public static List<TransferRequest> SampleJobs(string useCaseId)
        {
            if (useCaseId == "bank-correspondent")
            {
                return new List<TransferRequest>
                {
                    Job("EOD settlement to Beta and Gamma", "1", new[] { "3", "4" }, "/outbox/settlement-eod-20261223.xml", "FAN_OUT", "Restricted", "Interbank settlement obligation", "END_OF_DAY"),
                    Job("Supervisory report", "1", new[] { "7" }, "/outbox/supervisory-report.xml", "STORE_AND_FORWARD", "Secret", "Reporting obligation to the authority", "BUSINESS_DAYS")
                };
            }
            if (useCaseId == "auto-dealer")
            {
                return new List<TransferRequest>
                {
                    Job("2027 price-list distribution", "1", new[] { "4", "5", "6", "7" }, "/outbox/price-list-2027.csv", "BROADCAST_HUB", "Internal", "Dealership contract", "DAILY"),
                    Job("Recall campaign R12", "1", new[] { "4", "5", "6", "7" }, "/outbox/recall-campaign-R12.xml", "FAN_OUT", "Restricted", "Product safety obligation", "IMMEDIATE")
                };
            }
            if (useCaseId == "agency-branches")
            {
                return new List<TransferRequest>
                {
                    Job("Headquarters circular", "1", new[] { "4", "5", "6" }, "/outbox/circular-2026-12.pdf", "FAN_OUT", "Internal", "Internal communication", "BUSINESS_DAYS")
                };
            }
            return new List<TransferRequest>
            {
                Job("Demo transfer", "1", new[] { "2" }, "/outbox/ldp-document.txt", "POINT_TO_POINT", "Internal", "Operational test", "IMMEDIATE")
            };
        }

        private static TransferRequest Job(string name, string from, string[] to, string file, string pattern, string classification, string legal, string schedule) => new()
        {
            Name = name,
            FromNode = from,
            ToNodes = new List<string>(to),
            Files = new List<string> { file },
            Pattern = pattern,
            Classification = classification,
            LegalBasis = legal,
            Schedule = MftEngine.DefaultSchedule(schedule),
            RequireGhost = true,
            RequireApproval = classification is "Restricted" or "Secret",
            CreatedBy = "operatore.a",
            UseCaseId = null
        };

        private static SuiteState CustomNetwork()
        {
            var s = MftEngine.EmptyState();
            s.NetworkName = "LDP MFT network";
            s.UseCaseId = "custom";
            MftEngine.AddNode(s, MftEngine.CreateNode("1", "Node A", n => { n.X = 140; n.Y = 160; n.Role = "HEADQUARTERS"; n.Organization = "Operator"; n.Site = "Headquarters"; }));
            MftEngine.AddNode(s, MftEngine.CreateNode("2", "Node B", n => { n.X = 460; n.Y = 220; n.Role = "BRANCH"; n.Organization = "Operator"; n.Site = "Branch"; }));
            MftEngine.AddLink(s, "1", "2");
            MftEngine.SeedFile(s, "1", "ldp-document.txt", "/outbox", "payload-demo-node-a");
            MftEngine.SeedFile(s, "2", "branch-report.csv", "/outbox", "branch,ok");
            s.Audit.Clear();
            return s;
        }

        private static SuiteState BankNetwork()
        {
            var s = MftEngine.EmptyState();
            s.NetworkName = "LDP interbank network";
            s.UseCaseId = "bank-correspondent";
            void Add(string id, string name, double x, double y, string role, string org, string site, string ip, bool four = false, bool hsm = false, bool hold = false)
            {
                MftEngine.AddNode(s, MftEngine.CreateNode(id, name, n =>
                {
                    n.X = x; n.Y = y; n.Role = role; n.Organization = org; n.Site = site; n.Ip = ip;
                    n.FourEyes = four; n.HsmBacked = hsm; n.LegalHold = hold; n.RetentionDays = 3650;
                }));
            }
            Add("1", "Alpha Bank Core", 80, 80, "BANK_CORE", "Alpha Bank", "Milan", "10.10.1.10", true, true);
            Add("2", "Alpha DMZ Gateway", 340, 80, "DMZ_GATEWAY", "Alpha Bank", "Milan DMZ", "10.10.1.1", true, true);
            Add("3", "Beta Bank", 620, 40, "BANK_CORRESPONDENT", "Beta Bank", "Frankfurt", "10.20.1.10", true);
            Add("4", "Gamma Bank", 620, 200, "BANK_CORRESPONDENT", "Gamma Bank", "Paris", "10.30.1.10", true);
            Add("5", "Legal archive", 80, 280, "ARCHIVE", "Alpha Bank", "Digital vault", "10.10.1.50", hold: true);
            Add("6", "DR site", 340, 280, "DR_SITE", "Alpha Bank", "Rome DR", "10.10.2.10");
            Add("7", "Supervisor", 620, 340, "REGULATOR", "Authority", "Reports", "10.90.1.10", true);
            MftEngine.AddLink(s, "1", "2");
            MftEngine.AddLink(s, "2", "3");
            MftEngine.AddLink(s, "2", "4");
            MftEngine.AddLink(s, "1", "5");
            MftEngine.AddLink(s, "1", "6");
            MftEngine.AddLink(s, "2", "7");
            MftEngine.SeedFile(s, "1", "settlement-eod-20261223.xml", "/outbox", "<settlement bank=\"ALPHA\"/>", "Restricted");
            MftEngine.SeedFile(s, "1", "statement-beta.sta", "/outbox", "MT940-BETA", "Confidential");
            MftEngine.SeedFile(s, "1", "supervisory-report.xml", "/outbox", "<report/>", "Secret");
            MftEngine.SeedFile(s, "3", "ack-beta.txt", "/inbox", "ACK");
            s.Audit.Clear();
            return s;
        }

        private static SuiteState DealerNetwork()
        {
            var s = MftEngine.EmptyState();
            s.NetworkName = "OEM dealer network";
            s.UseCaseId = "auto-dealer";
            void Add(string id, string name, double x, double y, string role, string org, string site, string ip, bool four = false)
            {
                MftEngine.AddNode(s, MftEngine.CreateNode(id, name, n =>
                {
                    n.X = x; n.Y = y; n.Role = role; n.Organization = org; n.Site = site; n.Ip = ip; n.FourEyes = four;
                }));
            }
            Add("1", "OEM Headquarters", 80, 60, "HEADQUARTERS", "OEM Auto", "HQ", "10.1.0.10", true);
            Add("2", "North Hub", 320, 40, "REGIONAL_HUB", "OEM Auto", "Milan", "10.1.1.10");
            Add("3", "South Hub", 320, 220, "REGIONAL_HUB", "OEM Auto", "Naples", "10.1.2.10");
            Add("4", "Milan Centro Dealer", 580, 20, "DEALER", "Dealer MI", "Milan", "10.1.1.21");
            Add("5", "Turin Dealer", 580, 120, "DEALER", "Dealer TO", "Turin", "10.1.1.22");
            Add("6", "Naples Dealer", 580, 220, "DEALER", "Dealer NA", "Naples", "10.1.2.21");
            Add("7", "Bari Dealer", 580, 320, "DEALER", "Dealer BA", "Bari", "10.1.2.22");
            Add("8", "Warranty archive", 80, 260, "ARCHIVE", "OEM Auto", "Warranty vault", "10.1.0.50");
            foreach (var pair in new[] { ("1", "2"), ("1", "3"), ("2", "4"), ("2", "5"), ("3", "6"), ("3", "7"), ("1", "8") })
                MftEngine.AddLink(s, pair.Item1, pair.Item2);
            MftEngine.SeedFile(s, "1", "price-list-2027.csv", "/outbox", "sku,price\nA1,100");
            MftEngine.SeedFile(s, "1", "recall-campaign-R12.xml", "/outbox", "<recall id=\"R12\"/>", "Restricted");
            MftEngine.SeedFile(s, "1", "parts-catalog.zip", "/outbox", "ZIPDATA");
            MftEngine.SeedFile(s, "4", "warranty-claim-MI-1001.xml", "/outbox", "<claim vin=\"VINMI\"/>", "Confidential");
            MftEngine.SeedFile(s, "6", "warranty-claim-NA-2044.xml", "/outbox", "<claim vin=\"VINNA\"/>", "Confidential");
            s.Audit.Clear();
            return s;
        }

        private static SuiteState AgencyNetwork()
        {
            var s = MftEngine.EmptyState();
            s.NetworkName = "Agency and branch network";
            s.UseCaseId = "agency-branches";
            void Add(string id, string name, double x, double y, string role, string site, string ip, bool four = false)
            {
                MftEngine.AddNode(s, MftEngine.CreateNode(id, name, n =>
                {
                    n.X = x; n.Y = y; n.Role = role; n.Organization = "National Agency"; n.Site = site; n.Ip = ip; n.FourEyes = four;
                }));
            }
            Add("1", "Headquarters", 80, 80, "HEADQUARTERS", "Rome", "10.5.0.10", true);
            Add("2", "North Area", 320, 40, "REGIONAL_HUB", "Milan", "10.5.1.10");
            Add("3", "Central Area", 320, 200, "REGIONAL_HUB", "Rome", "10.5.2.10");
            Add("4", "Milan Duomo Branch", 580, 20, "BRANCH", "Milan", "10.5.1.21");
            Add("5", "Turin Branch", 580, 120, "BRANCH", "Turin", "10.5.1.22");
            Add("6", "Rome EUR Branch", 580, 220, "BRANCH", "Rome", "10.5.2.21");
            Add("7", "Contracts archive", 80, 280, "ARCHIVE", "Records", "10.5.0.50");
            foreach (var pair in new[] { ("1", "2"), ("1", "3"), ("2", "4"), ("2", "5"), ("3", "6"), ("1", "7") })
                MftEngine.AddLink(s, pair.Item1, pair.Item2);
            MftEngine.SeedFile(s, "1", "circular-2026-12.pdf", "/outbox", "CIRCULAR");
            MftEngine.SeedFile(s, "4", "cash-close-MI.csv", "/outbox", "cash,1200", "Confidential");
            MftEngine.SeedFile(s, "6", "customer-contract-8891.pdf", "/outbox", "CONTRACT", "Restricted");
            s.Audit.Clear();
            return s;
        }
    }
}
