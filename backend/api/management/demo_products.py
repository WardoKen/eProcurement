"""Products/services for the bulk demo suppliers, by registered category.

Each category has two demo suppliers, "... Trading A (Demo)" and "... Trading
B (Demo)". They get different, partly overlapping lists, so item-level
matching shows a gradient instead of identical suppliers. Entries are
separated by "; " here and stored one per line (see seed_demo_suppliers).
"""

DEMO_PRODUCTS = {
    'Advertising Agency Services': (
        'Advertising campaign planning; Billboard design; Social media advertising; Radio ad production; Print ad layout; Media buying',
        'Brand identity design; Tarpaulin and poster design; Social media content; Promotional video ads; Event branding',
    ),
    'Agricultural Chemicals': (
        'Herbicides; Insecticides; Fungicides; Molluscicides; Foliar sprays; Seed treatment chemicals',
        'Organic pesticides; Rodenticides; Plant growth regulators; Insecticides; Knapsack sprayers',
    ),
    'Agricultural Machinery and Equipment': (
        'Hand tractors; Rice transplanters; Water pumps for irrigation; Grass cutters; Rice threshers; Corn shellers',
        'Four-wheel tractors; Rotavators; Power tillers; Mechanical dryers; Hammer mills; Knapsack sprayers',
    ),
    'Agricultural Products (Seeds, Seedlings, Plants..)': (
        'Certified rice seeds; Hybrid corn seeds; Vegetable seeds; Fruit tree seedlings; Coconut seedlings',
        'Ornamental plants; Mahogany and narra seedlings; Vegetable seedlings; Grafted mango seedlings; Flower seeds',
    ),
    'Airconditioning Maintenance Services': (
        'Aircon cleaning; Freon recharging; Compressor repair; Preventive maintenance contracts; Split-type aircon servicing',
        'Centralized aircon servicing; Chiller maintenance; Duct cleaning; Aircon troubleshooting; Window-type aircon cleaning',
    ),
    'Airconditioning and Airconditioning Systems': (
        'Split-type air conditioners; Window-type air conditioners; Inverter air conditioners; Aircon installation; Copper tubes and insulation',
        'Floor-mounted air conditioners; Ceiling cassette units; Centralized aircon systems; Exhaust fans; Air curtains',
    ),
    'Aircraft Spare Parts': (
        'Aircraft tires; Brake assemblies; Aviation filters; Spark plugs for aircraft; Avionics components',
        'Rotables and repairables; Aircraft bearings; Hydraulic hoses; Cabin lighting; Aircraft batteries',
    ),
    'Ammunitions and Explosives': (
        'Handgun ammunition; Rifle ammunition; Shotgun shells; Training ammunition; Blank cartridges',
        'Mining explosives; Detonators; Blasting caps; Safety fuses; Practice ammunition',
    ),
    'Animal Feeds': (
        'Hog grower feeds; Broiler starter feeds; Layer mash; Fish pellets; Cattle feeds',
        'Goat feeds; Duck feeds; Feed supplements; Premixes and vitamins; Poultry finisher feeds',
    ),
    'Appliances': (
        'Refrigerators; Electric fans; Microwave ovens; Water dispensers; Washing machines; Rice cookers',
        'Chest freezers; Electric kettles; Induction cookers; Flat-screen televisions; Air coolers',
    ),
    'Architectural Design': (
        'Building design; Floor plan drafting; 3D rendering; Site development plans; Interior layout',
        'Campus master planning; Renovation design; Structural coordination; Construction drawings; Landscape design',
    ),
    'Arts and Crafts Accessories and Supplies': (
        'Oil pastels; Watercolor sets; Acrylic paints; Paint brushes; Sketch pads; Colored paper',
        'Craft glue; Art paper; Canvas boards; Modeling clay; Glitter and sequins; Easels',
    ),
    'Audio and Visual Equipment': (
        'Video tripods with fluid head; Wireless lavalier microphones; LED video lights; Camera sliders; '
        'Shotgun microphones; Light stands and softboxes; Field audio recorders',
        'LCD projectors; PA speakers; Audio mixers; Conference microphones; Projector screens; LED wall displays; Amplifiers',
    ),
    'Automation Equipment': (
        'Programmable logic controllers; Industrial sensors; HMI touch panels; Variable frequency drives; Control relays',
        'Servo motors; Pneumatic actuators; SCADA software; Proximity sensors; Control panels',
    ),
    'Aviation Products': (
        'Aviation fuel; Aviation lubricants; Ground support equipment; Pilot headsets; Flight bags',
        'Runway lights; Windsocks; Aviation chart supplies; Hangar equipment; Aircraft tow bars',
    ),
    'Aviation Services': (
        'Aircraft chartering; Aircraft maintenance; Pilot training; Ground handling; Flight planning',
        'Aerial survey flights; Aircraft inspection; Hangar rental; Fueling services; Air ambulance',
    ),
    'Bedclothes, Linens and Towels': (
        'Bed sheets; Pillow cases; Bath towels; Blankets; Mattress covers',
        'Hospital linens; Comforters; Hand towels; Curtains; Table cloths; Pillows',
    ),
    'Beverages': (
        'Bottled water; Fruit juices; Instant coffee; Soft drinks; Powdered juice drinks',
        'Ground coffee; Tea bags; Energy drinks; Purified water in gallons; Chocolate drinks',
    ),
    'Books, Maps and Other Publications': (
        'Textbooks; Reference books; Dictionaries; Atlases and maps; Journals and periodicals',
        'E-books; Children\'s books; Technical manuals; Wall maps; Globes; Law books',
    ),
    'Cargo Forwarding and Hauling Services': (
        'Truck hauling; Cargo forwarding; Container trucking; Heavy equipment hauling; Moving services',
        'Door-to-door delivery; Sea cargo forwarding; Warehouse services; Customs brokerage; Office relocation',
    ),
    'Catering Services': (
        'Packed meals; Buffet catering; Snacks for seminars; Event catering; Coffee breaks',
        'Boodle fight catering; Graduation catering; Packed snacks; Cocktail catering; Food trays',
    ),
    'Chemical Detergents': (
        'Powder detergent; Liquid detergent; Dishwashing liquid; Fabric conditioner; Bleach',
        'Industrial degreaser; Floor cleaner; Toilet bowl cleaner; Glass cleaner; Hand soap',
    ),
    'Chemicals and Chemical Products': (
        'Hydrochloric acid; Sodium hydroxide; Chlorine granules; Ethyl alcohol; Laboratory reagents',
        'Industrial solvents; Water treatment chemicals; Isopropyl alcohol; Muriatic acid; Caustic soda',
    ),
    'Communication Equipment': (
        'Two-way radios; Radio base stations; Satellite phones; Repeaters; IP phones',
        'PABX systems; Handheld radios; Intercom systems; Mobile phones; Antennas and masts',
    ),
    'Communication Equipment & Parts and Accessories': (
        'Radio batteries; Antennas; Coaxial cables; Radio chargers; Headsets for radios',
        'Telephone handsets; Phone cords; Radio holsters; Speaker microphones; Connectors and adapters',
    ),
    'Computer Furniture': (
        'Computer tables; Ergonomic office chairs; Server racks; Computer lab tables; Keyboard trays',
        'Gaming chairs; L-shaped computer desks; Monitor arms; Printer stands; CPU holders',
    ),
    'Construction Equipment': (
        'Concrete mixers; Plate compactors; Backhoe rental; Scaffolding; Jackhammers',
        'Road rollers; Dump truck rental; Generators; Concrete vibrators; Bar cutters',
    ),
    'Construction Management Services': (
        'Project management; Construction supervision; Cost estimation; Quality control; Scheduling',
        'Contract administration; Site inspection; Progress billing review; Safety management; Value engineering',
    ),
    'Construction Materials and Supplies': (
        'Portland cement; Deformed steel bars; Concrete hollow blocks; Gravel and sand; Plywood; Lumber',
        'Ready-mix concrete; GI sheets; Ceramic tiles; Paint; Roofing materials; Steel pipes',
    ),
    'Construction Projects': (
        'School building construction; Road concreting; Drainage systems; Building renovation; Covered courts',
        'Perimeter fences; Water systems; Classroom repairs; Multi-purpose halls; Comfort rooms',
    ),
    'Consulting Services': (
        'Management consulting; Feasibility studies; Training and seminars; Process improvement; Strategic planning',
        'ISO certification consulting; HR consulting; Financial advisory; Research studies; Policy review',
    ),
    'Corporate Giveaways': (
        'Customized tumblers; Printed T-shirts; Tote bags; USB flash drives with logo; Umbrellas; Notebooks',
        'Ballpens with logo; Keychains; Lanyards; Mugs; Caps; Planners',
    ),
    'Dairy Products': (
        'Fresh milk; Evaporated milk; Condensed milk; Cheese; Butter',
        'Powdered milk; Yogurt; Ice cream; Cream; Carabao milk',
    ),
    'Diagnostic and Laboratory Services': (
        'Complete blood count; Urinalysis; Drug testing; Chest X-ray; Fecalysis',
        'Water testing; Medical examination packages; ECG; Blood chemistry; Soil testing',
    ),
    'Drugs and Medicines': (
        'Paracetamol tablets; Amoxicillin capsules; Mefenamic acid; Oral rehydration salts; Vitamins; Antihistamines',
        'Antibiotics; Losartan tablets; Metformin tablets; Cough syrups; Antacids; Vaccines',
    ),
    'Editorial, Design, Graphic and Fine Art Services': (
        'Layout and design; Book editing; Illustration; Logo design; Proofreading',
        'Infographic design; Magazine layout; Fine art commissions; Copywriting; Photo editing',
    ),
    'Educational Materials and Supplies': (
        'Science kits; Learning modules; Flash cards; Educational charts; Whiteboards',
        'Teaching aids; Math manipulatives; Classroom posters; Laboratory models; Workbooks',
    ),
    'Electrical Supplies': (
        'THHN wires; Circuit breakers; Convenience outlets; Light switches; PVC conduits; Electrical tape',
        'LED bulbs; Extension cords; Panel boards; Junction boxes; Wire connectors; Safety breakers',
    ),
    'Electrical Systems and Lighting Components': (
        'LED panel lights; Floodlights; Streetlights; Emergency lights; Lighting fixtures',
        'Solar streetlights; Transformers; Switchgear; High-bay lights; Ballasts and drivers',
    ),
    'Electronic Parts and Components': (
        'Resistors; Capacitors; Microcontrollers; Arduino boards; Sensors; Breadboards',
        'Raspberry Pi boards; Integrated circuits; LEDs; Relays; Soldering supplies; Jumper wires',
    ),
    'Engineering and Laboratory Testing Equipment': (
        'Universal testing machines; Concrete compression testers; Multimeters; Oscilloscopes; Sieve shakers',
        'Moisture meters; Hardness testers; Data loggers; Function generators; Soil testing kits',
    ),
    'Environmental Health/Safety Equipment': (
        'Air quality monitors; Noise level meters; Gas detectors; Water quality testers; Spill kits',
        'Fume hoods; Eyewash stations; Respirators; Sound level meters; Radiation detectors',
    ),
    'Events Management': (
        'Event planning; Venue styling; Sound and lights rental; Program hosting; Registration booths',
        'Seminar organizing; Graduation ceremonies; Stage design; Event coordination; Photo booths',
    ),
    'Fertilizers': (
        'Urea fertilizer; Complete fertilizer 14-14-14; Ammonium sulfate; Organic fertilizer; Muriate of potash',
        'Foliar fertilizer; Vermicompost; Ammophos; Calcium nitrate; Bio-fertilizers',
    ),
    'Fire Fighting & Rescue and Safety Equipment': (
        'Fire extinguishers; Fire hoses; Fire alarm systems; Smoke detectors; Emergency lights; Fire blankets',
        'Firefighter suits; Rescue ropes; Breathing apparatus; Fire extinguisher refilling; Fire hose cabinets',
    ),
    'Fixtures': (
        'Kitchen sinks; Faucets; Water closets; Lavatories; Shower sets',
        'Door knobs and locksets; Cabinet hinges; Towel bars; Urinals; Light fixtures',
    ),
    'Flags': (
        'Philippine flags; Flagpoles; Institutional flags; Table flags; Flag stands',
        'Banners; Bunting; Custom-printed flags; Outdoor flags; Flag accessories',
    ),
    'Food Processing Equipment': (
        'Meat grinders; Vacuum sealers; Food dehydrators; Juice extractors; Commercial blenders',
        'Bread ovens; Dough mixers; Food slicers; Pasteurizers; Packaging machines',
    ),
    'Food Stuff': (
        'Rice; Canned goods; Noodles; Cooking oil; Sugar; Flour',
        'Coffee; Biscuits; Condiments; Dried fish; Eggs; Vegetables',
    ),
    'Freight Forwarder Services': (
        'International freight; Air freight; Sea freight; Customs clearance; Cargo insurance',
        'Consolidation services; Door-to-door shipping; Import and export handling; Warehousing; Trucking',
    ),
    'Fuels/Fuel Additives & Lubricants & Anti Corrosive': (
        'Diesel; Gasoline; Engine oil; Hydraulic oil; Grease',
        'Fuel additives; Anti-rust spray; Gear oil; Brake fluid; Coolant; Kerosene',
    ),
    'Furniture': (
        'Office tables; Office chairs; Steel cabinets; Conference tables; School desks; Bookshelves',
        'Sofas; Filing cabinets; Monobloc chairs; Library tables; Wooden cabinets; Lockers',
    ),
    'Furniture Parts and Accessories': (
        'Chair casters; Gas lifts; Table legs; Drawer slides; Cabinet locks',
        'Chair armrests; Upholstery foam; Glass tabletops; Furniture handles; Hinges',
    ),
    'Games and Toys': (
        'Board games; Educational toys; Puzzles; Building blocks; Stuffed toys',
        'Chess sets; Playground balls; Toy cars; Dolls; Card games',
    ),
    'Gaming Equipment and Paraphernalia': (
        'Gaming consoles; Game controllers; Gaming headsets; Gaming keyboards; Gaming chairs',
        'Gaming monitors; Esports tables; Gaming mice; VR headsets; Streaming equipment',
    ),
    'Garments': (
        'School uniforms; Office uniforms; T-shirts; Polo shirts; Jackets; PE uniforms',
        'Lab gowns; Barong Tagalog; Aprons; Scrub suits; Jogging pants; Caps',
    ),
    'General Contractor': (
        'Building construction; Renovation works; Electrical works; Plumbing works; Painting works',
        'Civil works; Road construction; Waterproofing; Steel fabrication; Site development',
    ),
    'General Engineering Services': (
        'Structural design; Electrical design; Mechanical design; Engineering inspection; Plumbing design',
        'Fire protection design; Energy audits; Load testing; As-built plans; Engineering consultancy',
    ),
    'General Merchandise': (
        'Office supplies; Janitorial supplies; Hardware items; Kitchen utensils; Plastic containers; Batteries',
        'Electrical supplies; Groceries; School supplies; Tools; Storage boxes; Flashlights',
    ),
    'General Repair and Maintenance Services': (
        'Building repair; Plumbing repair; Electrical repair; Carpentry; Painting services',
        'Roof repair; Door and window repair; Furniture repair; Masonry work; Welding services',
    ),
    'Geotechnical Instrumentation': (
        'Piezometers; Inclinometers; Settlement gauges; Load cells; Data loggers',
        'Extensometers; Strain gauges; Crack meters; Earth pressure cells; Tiltmeters',
    ),
    'Grocery Items': (
        'Rice; Canned sardines; Instant noodles; Coffee; Sugar; Cooking oil',
        'Biscuits; Powdered milk; Corned beef; Soy sauce and vinegar; Bottled water; Detergent',
    ),
    'Guns and Weapons': (
        'Pistols; Shotguns; Rifles; Gun holsters; Gun cleaning kits',
        'Batons; Pepper spray; Gun safes; Magazines; Gun cases',
    ),
    'Hardware and Construction Supplies': (
        'Nails; Screws and bolts; Hand tools; Paint brushes; PVC pipes; Padlocks',
        'Power drills; Angle grinders; Plywood; Cement; Plumbing fittings; Measuring tapes',
    ),
    'Helicopters - Parts': (
        'Rotor blades; Helicopter engines parts; Transmission parts; Tail rotor assemblies; Helicopter filters',
        'Main rotor hubs; Swashplates; Landing skids; Helicopter avionics; Helicopter bearings',
    ),
    'Horizontal Directional Drilling': (
        'Directional drilling; Underground pipe installation; Fiber optic conduit boring; Water line boring; Drill rig rental',
        'Trenchless installation; Electrical conduit boring; Pilot hole drilling; Reaming; HDD consulting',
    ),
    'Hospital / Medical Equipment': (
        'Hospital beds; Patient monitors; Wheelchairs; Stretchers; Suction machines; Oxygen concentrators',
        'Defibrillators; Infusion pumps; ECG machines; Examination tables; Sterilizers; Nebulizers',
    ),
    'Hospital / Medical Equipment Services': (
        'Medical equipment calibration; Biomedical repair; Preventive maintenance; Equipment installation; Oxygen system servicing',
        'X-ray machine servicing; Sterilizer repair; Dental unit repair; Equipment rental; Technical training',
    ),
    'Hotel and Lodging and Meeting Facilities': (
        'Function rooms; Hotel accommodation; Seminar venues; Conference packages; Meals for events',
        'Board rooms; Overnight lodging; Live-in seminar packages; Ballroom rental; Breakout rooms',
    ),
    'Hydrological Instruments': (
        'Rain gauges; Water level sensors; Current meters; Flow meters; Stream gauges',
        'Water quality sondes; Automatic weather stations; Evaporation pans; Data loggers; Turbidity meters',
    ),
    'IT Broadcasting and Telecommunications': (
        'Broadcast cameras; Video switchers; Streaming encoders; Broadcast servers; Satellite receivers',
        'Transmitters; Studio monitors; Radio broadcast consoles; IPTV systems; Broadcast software',
    ),
    'Industrial Machinery and Equipment': (
        'Lathe machines; Milling machines; Drill presses; Welding machines; Air compressors',
        'Hydraulic presses; CNC machines; Band saws; Industrial generators; Conveyor systems',
    ),
    'Industrial Safety Equipment': (
        'Safety helmets; Safety shoes; Reflective vests; Safety gloves; Safety goggles',
        'Full body harnesses; Ear muffs; Face shields; Respirators; Safety cones',
    ),
    'Industrial pumps and compressors': (
        'Centrifugal pumps; Submersible pumps; Booster pumps; Air compressors; Diaphragm pumps',
        'Screw compressors; Fire pumps; Sewage pumps; Vacuum pumps; Pump repair',
    ),
    'Information Technology': (
        'Desktop computers; Laptops; Servers; Network switches; Wireless access points; Software licenses',
        'All-in-one computers; Tablets; Firewalls; Network attached storage; Routers; Antivirus subscriptions',
    ),
    'Information Technology Parts & Peripheral': (
        'Keyboards; Computer mouse; Monitors; Solid state drives (SSD); RAM modules; UPS; Toner cartridges',
        'Printers; Scanners; Webcams; Headsets; External hard drives; Ink cartridges; Network cables',
    ),
    'Institutional food services equipment': (
        'Commercial gas ranges; Chafing dishes; Food warmers; Commercial refrigerators; Stainless work tables',
        'Commercial rice cookers; Deep fryers; Steam tables; Exhaust hoods; Dishwashers',
    ),
    'Internet Services': (
        'Fiber internet; Dedicated internet access; Wireless broadband; Leased lines; Static IP',
        'Campus Wi-Fi services; Satellite internet; Mobile data plans; Managed network services; Bandwidth upgrades',
    ),
    'Investigative Equipment': (
        'Forensic kits; Fingerprint kits; Evidence bags; Body cameras; Metal detectors',
        'Digital forensic software; Breathalyzers; Night vision devices; Voice recorders; UV flashlights',
    ),
    'Janitorial Equipment': (
        'Floor polishers; Vacuum cleaners; Pressure washers; Janitorial carts; Wet and dry vacuums',
        'Floor scrubbers; Carpet extractors; Mop buckets with wringer; Leaf blowers; Hand dryers',
    ),
    'Janitorial Services': (
        'Building cleaning; Floor waxing; Window cleaning; Restroom sanitation; Grounds maintenance',
        'Deep cleaning; Disinfection services; Carpet cleaning; Garbage collection; Gardening services',
    ),
    'Janitorial Supplies': (
        'Mops; Brooms; Trash bags; Disinfectant; Toilet paper; Floor wax',
        'Dustpans; Hand soap; Bleach; Rags; Glass cleaner; Garbage bins',
    ),
    'Kitchenware': (
        'Cooking pots; Frying pans; Kitchen knives; Ladles; Food containers',
        'Plates and bowls; Glassware; Cutlery sets; Chopping boards; Thermos',
    ),
    'Laboratory Supplies and Equipment': (
        'Beakers; Test tubes; Microscopes; Laboratory glassware; Pipettes; Petri dishes',
        'Analytical balances; Hot plates; Centrifuges; Autoclaves; pH meters; Fume hoods',
    ),
    'Laundry Services': (
        'Wash and fold; Dry cleaning; Linen laundry; Uniform cleaning; Curtain cleaning',
        'Hospital linen laundry; Pressing services; Stain removal; Pickup and delivery laundry; Blanket cleaning',
    ),
    'Lease and Rental of Property or Building': (
        'Office space rental; Warehouse rental; Function hall rental; Parking space rental; Storage rental',
        'Commercial space lease; Dormitory rental; Lot rental; Satellite office lease; Event space rental',
    ),
    'Life and accident insurance': (
        'Group life insurance; Accident insurance; Health insurance; Travel insurance; Student insurance',
        'Personal accident cover; Hospitalization plans; Property insurance; Vehicle insurance; Fidelity bonds',
    ),
    'Lifting equipment and accessories': (
        'Chain blocks; Wire ropes; Lifting slings; Shackles; Hydraulic jacks',
        'Forklifts; Electric hoists; Pallet jacks; Lifting clamps; Gantry cranes',
    ),
    'Live Animals (Livestock, Birds, Live fish & etc..)': (
        'Piglets; Native chickens; Goats; Tilapia fingerlings; Carabaos',
        'Cattle; Ducks; Milkfish fingerlings; Rabbits; Breeder pigs',
    ),
    'Machine Tools': (
        'Lathe tools; Drill bits; End mills; Cutting tools; Grinding wheels',
        'Taps and dies; Vises; Milling cutters; Reamers; Tool holders',
    ),
    'Mail and Cargo Transport Services': (
        'Courier services; Document delivery; Parcel delivery; Express mail; Registered mail',
        'Same-day delivery; Bulk mailing; Freight delivery; Pouch services; Messenger services',
    ),
    'Mailing Supplies': (
        'Mailing envelopes; Bubble wrap envelopes; Shipping boxes; Packaging tape; Mailing labels',
        'Document mailers; Padded envelopes; Courier pouches; Postal scales; Stamps',
    ),
    'Marine Transport': (
        'Passenger ferry services; Cargo shipping; Boat charter; Barge services; Vessel chartering',
        'Inter-island cargo; Roll-on roll-off shipping; Tugboat services; Fishing vessel rental; Water taxi',
    ),
    'Maritime Spare Parts': (
        'Marine engines parts; Propellers; Anchors; Marine pumps; Navigation lights',
        'Life jackets; Marine batteries; Mooring ropes; Marine filters; Bilge pumps',
    ),
    'Market Research Services': (
        'Customer surveys; Focus group discussions; Market studies; Data analysis; Feasibility research',
        'Opinion polls; Tracer studies; Competitor analysis; Brand research; Online surveys',
    ),
    'Medical Supplies and Laboratory Instrument': (
        'Surgical gloves; Face masks; Syringes; Cotton and gauze; Alcohol; Thermometers',
        'Blood pressure monitors; Glucometers; Bandages; IV sets; Stethoscopes; Specimen containers',
    ),
    'Medical and Dental Equipment': (
        'Dental chairs; Dental X-ray units; Autoclaves; Examination lights; Patient monitors',
        'Dental handpieces; Ultrasonic scalers; Hospital beds; Suction units; Medical carts',
    ),
    'Metal Fabrication': (
        'Steel gates; Grills and railings; Steel trusses; Stainless steel tables; Metal cabinets',
        'Steel stairs; Water tank stands; Signage frames; Welding works; Aluminum windows',
    ),
    'Meteorological Equipments and Instruments': (
        'Automatic weather stations; Rain gauges; Anemometers; Barometers; Thermometers',
        'Hygrometers; Wind vanes; Lightning detectors; Weather radar parts; Data loggers',
    ),
    'Microfilm Equipment': (
        'Microfilm readers; Microfilm scanners; Microfiche readers; Film processors; Archive scanners',
        'Microfilm printers; Digitizing stations; Film duplicators; Aperture card scanners; Reader-printers',
    ),
    'Microfilm Equipment - Supplies and Accesories': (
        'Microfilm rolls; Microfiche jackets; Film reels; Storage boxes; Reader lamps',
        'Film cartridges; Archival sleeves; Cleaning kits; Replacement lenses; Toner for reader-printers',
    ),
    'Mining Equipment and Supplies': (
        'Rock drills; Mining helmets; Ore crushers; Conveyor belts; Mine ventilation fans',
        'Drill bits; Mining lamps; Ball mills; Screening equipment; Safety harnesses',
    ),
    'Musical Instrument Parts and Accesories': (
        'Guitar strings; Drumsticks; Instrument cables; Music stands; Reeds',
        'Drum heads; Guitar picks; Tuners; Instrument cases; Microphone stands',
    ),
    'Musical Instruments': (
        'Acoustic guitars; Keyboards; Drum sets; Violins; Trumpets',
        'Electric guitars; Bandurria and rondalla instruments; Flutes; Xylophones; Saxophones',
    ),
    'Navigation Equipment': (
        'GPS receivers; Marine radar; Compasses; Echo sounders; Chart plotters',
        'AIS transponders; Autopilots; Nautical charts; Handheld GPS; Gyrocompasses',
    ),
    'Newspapers': (
        'Daily newspaper subscriptions; Broadsheet newspapers; Tabloids; Digital newspaper access; Weekly papers',
        'Local newspapers; Business newspapers; Newspaper delivery; Magazine subscriptions; Archive copies',
    ),
    'Office Equipment': (
        'Photocopiers; Paper shredders; Laminating machines; Binding machines; Paper cutters; Typewriters',
        'Calculators; Time recorders; Cash registers; Label printers; Money counters; Fax machines',
    ),
    'Office Equipment Parts and Accessories': (
        'Photocopier drums; Shredder blades; Laminator rollers; Fuser units; Feed rollers',
        'Printer trays; Calculator adapters; Binding combs; Shredder oil; Copier maintenance kits',
    ),
    'Office Equipment Supplies and Consumables': (
        'Toner cartridges; Ink cartridges; Drum units; Laminating film; Binding rings',
        'Ribbon cartridges; Thermal paper rolls; Label tapes; Photo paper; Staples for copiers',
    ),
    'Office Supplies and Devices': (
        'Bond paper; Ballpens; Folders; Staplers; Fasteners; Notebooks',
        'Envelopes; Sticky notes; Correction tape; Record books; Scissors; Paper clips',
    ),
    'Oil/Heat Chemical Resistant Rubber': (
        'Rubber gaskets; Rubber hoses; Oil seals; O-rings; Rubber sheets',
        'Heat-resistant gloves; Rubber matting; Chemical-resistant boots; Rubber linings; Expansion joints',
    ),
    'Ordnance Products': (
        'Training ordnance; Grenade launchers parts; Mortar rounds; Ordnance storage boxes; Fuzes',
        'Artillery parts; Demolition kits; Ordnance handling tools; Practice rounds; Ammunition cans',
    ),
    'Packaging Supplies and Materials': (
        'Corrugated boxes; Packaging tape; Stretch film; Bubble wrap; Plastic bags',
        'Paper bags; Styrofoam; Strapping bands; Labels; Food packaging containers',
    ),
    'Personal Care Products': (
        'Bath soap; Shampoo; Toothpaste; Alcohol; Deodorant',
        'Hand sanitizer; Lotion; Feminine hygiene products; Toothbrushes; Diapers',
    ),
    'Pest Control Products': (
        'Insecticide sprays; Rat poison; Termite treatment chemicals; Mosquito repellent; Bait stations',
        'Glue traps; Larvicides; Fogging chemicals; Ant baits; Cockroach gel',
    ),
    'Pest Control Services': (
        'Termite treatment; Fogging; Rodent control; General pest control; Mosquito control',
        'Soil poisoning; Bed bug treatment; Disinfection; Bird control; Monthly pest control contracts',
    ),
    'Photographic Equipment': (
        'Mirrorless digital cameras; DSLR cameras; Camera lenses; Camera bags; Memory cards; Camera batteries',
        'Studio flash units; Photo backdrops; Film cameras; Photo printers; Reflectors; Light meters',
    ),
    'Photographic Parts, Supplies and Accessories': (
        'Camera straps; Lens filters; Lens caps; Battery grips; Camera cleaning kits',
        'Photo paper; Film rolls; Camera remote triggers; Lens hoods; Camera rain covers',
    ),
    'Photography Services': (
        'Event photography; ID photos; Graduation pictorials; Product photography; Photo coverage',
        'Aerial drone photography; Photo editing; Studio portraits; Yearbook photography; Video coverage',
    ),
    'Plastic Products': (
        'Plastic chairs; Plastic drums; Plastic containers; Plastic pallets; Water tanks',
        'Plastic bags; Plastic crates; Garbage bins; Plastic tables; PVC sheets',
    ),
    'Power Generation and Distribution Machinery': (
        'Diesel generators; Transformers; Automatic transfer switches; Solar panels; Inverters',
        'Gensets rental; Switchgear; Capacitor banks; Distribution panels; Battery banks',
    ),
    'Preserved or Processed Foods': (
        'Canned goods; Dried mangoes; Sausages; Corned beef; Pickles',
        'Instant noodles; Frozen meat; Jams and spreads; Smoked fish; Canned fruits',
    ),
    'Print and Broadcast and Aerial Advertising': (
        'Newspaper ads; Radio advertising; TV commercials; Billboard placement; Aerial banners',
        'Magazine ads; LED billboard ads; Online video ads; Transit ads; Classified ads',
    ),
    'Printing Services': (
        'Tarpaulin printing; Offset printing; Certificate printing; Book printing; Brochure printing',
        'ID printing; Sticker printing; Large format printing; Calendar printing; Business cards',
    ),
    'Printing Supplies': (
        'Printing ink; Offset plates; Printing paper; Tarpaulin rolls; Sticker paper',
        'Vinyl rolls; Lamination film; Sublimation ink; Photo paper; Printer heads',
    ),
    'Public Relations Programs or Services': (
        'Press releases; Media relations; Crisis communication; Event publicity; Press conferences',
        'Community relations; Social media management; Speech writing; Media monitoring; Publicity campaigns',
    ),
    'Purses, handbags and bags': (
        'Backpacks; Laptop bags; Tote bags; Document bags; Travel bags',
        'Handbags; Sling bags; Duffel bags; Pouches; Conference bags',
    ),
    'Pyrotechnics and Fireworks': (
        'Fireworks display; Aerial shells; Fountains; Sparklers; Fireworks show services',
        'Cold sparks; Smoke effects; Confetti cannons; Stage pyrotechnics; Firecrackers',
    ),
    'Quartermaster Items': (
        'Uniforms; Combat boots; Tents; Sleeping bags; Canteens',
        'Ponchos; Rucksacks; Mess kits; Helmets; Field jackets',
    ),
    'Radiological/Diagnostic Equipment': (
        'X-ray machines; Ultrasound machines; CT scanners; Mammography units; X-ray film processors',
        'Digital radiography systems; Portable X-ray units; Lead aprons; Dosimeters; Image viewers',
    ),
    'Real Estate Developement and Maintenance': (
        'Property development; Building maintenance; Property management; Land development; Subdivision planning',
        'Facility management; Estate maintenance; Landscaping; Housing development; Property appraisal',
    ),
    'Reproduction Services': (
        'Photocopying; Document scanning; Bookbinding; Printing of forms; Blueprint reproduction',
        'Large format copying; Lamination; Digital archiving; Duplicating services; Plan printing',
    ),
    'Rice Milling Services': (
        'Rice milling; Palay drying; Rice polishing; Rice storage; Hauling of palay',
        'Custom milling; Rice grading; Bran processing; Warehouse storage; Rice packaging',
    ),
    'Safety and Occupational Products': (
        'Safety shoes; Hard hats; Safety vests; Gloves; Goggles; Ear plugs',
        'First aid kits; Safety signs; Face masks; Fall protection harnesses; Rain coats',
    ),
    'Sale of Property or Building': (
        'Commercial lots; Residential lots; Office buildings; Warehouses; Agricultural land',
        'Condominium units; Industrial lots; Farm lots; Townhouses; Commercial buildings',
    ),
    'Security Services': (
        'Security guards; Armed guards; Event security; CCTV monitoring; Roving patrol',
        'Lady guards; Executive protection; K9 security; Security consulting; Access control services',
    ),
    'Security Surveillance and Detection Equipment': (
        'CCTV cameras; Network video recorders; Walk-through metal detectors; Access control systems; Biometric scanners',
        'IP cameras; Alarm systems; X-ray baggage scanners; Handheld metal detectors; Video door phones',
    ),
    'Services': (
        'Manpower services; Messengerial services; Technical support; Data encoding; Clerical services',
        'Maintenance services; Driver services; Training services; Transcription; Encoding services',
    ),
    'Signage and Accessories': (
        'Acrylic signage; LED signage; Building signs; Directional signs; Name plates',
        'Panaflex signage; Wayfinding signs; Safety signage; Office door signs; Standees',
    ),
    'Sporting Goods': (
        'Basketballs; Volleyballs; Badminton rackets; Table tennis sets; Sports uniforms; Chess sets',
        'Football balls; Jerseys; Running shoes; Gym equipment; Medals and trophies; Nets',
    ),
    'Structured Cabling': (
        'Cat6 cabling; Fiber optic cabling; Patch panels; Network racks; Cable management',
        'Cat6A cabling; Fiber splicing; Keystone jacks; Cable testing; Wall plates',
    ),
    'Sub-station Contractors': (
        'Substation construction; Transformer installation; Switchyard works; Protection relays; Grounding systems',
        'Substation maintenance; Power line connection; Metering installation; SCADA integration; Testing and commissioning',
    ),
    'Surveying Instruments': (
        'Total stations; GPS survey receivers; Auto levels; Theodolites; Leveling rods',
        'Laser levels; Measuring wheels; Tripods for survey; Drone mapping systems; Prisms',
    ),
    'Surveying Services': (
        'Land surveying; Topographic surveys; Relocation surveys; Subdivision surveys; Hydrographic surveys',
        'Drone mapping; As-built surveys; Geodetic surveys; Boundary surveys; Lot segregation',
    ),
    'Systems Integration': (
        'Network integration; Software development; Database systems; Systems installation; IT consulting',
        'ERP implementation; Cloud migration; Data center setup; Security integration; Systems maintenance',
    ),
    'Telecommunications Engineering': (
        'Cell site design; Microwave links; Fiber network design; Radio frequency planning; Tower installation',
        'Telecom maintenance; Network optimization; Antenna installation; Telecom audits; Transmission engineering',
    ),
    'Telecommunications Provider': (
        'Mobile postpaid plans; Landline services; Fiber internet; Leased lines; SMS services',
        'Mobile data plans; Toll-free numbers; Conference calling; Managed voice services; Wireless broadband',
    ),
    'Textiles': (
        'Cotton fabric; Polyester fabric; Uniform cloth; Curtain fabric; Canvas',
        'Denim; Linen fabric; Upholstery fabric; Knitted fabric; Thread and yarn',
    ),
    'Timepieces and Jewelry and Gemstone Products': (
        'Wristwatches; Wall clocks; Service award rings; Medals; Pins and badges',
        'Commemorative rings; Desk clocks; Necklaces; Plaques with clocks; Cufflinks',
    ),
    'Tokens and Awards': (
        'Trophies; Plaques; Medals; Certificates holders; Glass awards',
        'Crystal awards; Ribbons; Tokens of appreciation; Wooden plaques; Engraved pins',
    ),
    'Traffic Control Systems': (
        'Traffic lights; Traffic cones; Road barriers; Speed humps; Road signs',
        'Solar traffic lights; Lane markers; Pedestrian signals; Traffic controllers; Reflective studs',
    ),
    'Transmission and Distribution Lines': (
        'Power line construction; Electric poles; Overhead conductors; Line hardware; Insulators',
        'Underground cabling; Line maintenance; Pole installation; Distribution transformers; Service drops',
    ),
    'Transportation and Communications Services': (
        'Shuttle services; Vehicle rental; Bus charter; Courier services; Van rental',
        'Field trip transportation; Airport transfers; Truck rental; Communication services; Driver services',
    ),
    'Travel, Food, Lodging and Entertainment Services': (
        'Airline ticketing; Hotel booking; Tour packages; Travel arrangements; Visa assistance',
        'Team building packages; Meals and lodging; Educational tours; Conference travel; Resort packages',
    ),
    'Vehicle Parts and Accessories': (
        'Tires; Car batteries; Brake pads; Oil filters; Spark plugs; Wiper blades',
        'Shock absorbers; Headlights; Timing belts; Air filters; Clutch assemblies; Seat covers',
    ),
    'Vehicle Repair and Maintenance': (
        'Engine repair; Change oil; Brake servicing; Aircon servicing for vehicles; Tune-up',
        'Body repair and painting; Wheel alignment; Transmission repair; Electrical repair; Underchassis repair',
    ),
    'Vehicles': (
        'Pickup trucks; Vans; Sedans; Motorcycles; Buses',
        'SUVs; Ambulances; Dump trucks; Multicabs; Service vehicles',
    ),
    'Veterinary Products and Supplies': (
        'Animal vaccines; Dewormers; Veterinary antibiotics; Vitamins for livestock; Syringes for animals',
        'Disinfectants for farms; Artificial insemination supplies; Wound sprays; Feed additives; Ear tags',
    ),
    'Video Production Services': (
        'Video coverage; Documentary production; Promotional videos; Video editing; Live streaming',
        'Drone videography; Animation; Corporate videos; Event highlights; Audio-visual presentations',
    ),
    'Waste Management and Recycling': (
        'Garbage collection; Hazardous waste disposal; Recycling services; Septic tank siphoning; Waste segregation bins',
        'Medical waste disposal; Composting; E-waste recycling; Materials recovery facility; Waste hauling',
    ),
    'Water Service Connection Materials/Fittings': (
        'PVC pipes; HDPE pipes; Water meters; Gate valves; Pipe fittings',
        'GI pipes; Tapping saddles; Ball valves; Couplings; Water meter boxes',
    ),
    'Water and Waste Water Treatment Supply & Disposal': (
        'Water filtration systems; Chlorinators; Sewage treatment plants; Water testing kits; Activated carbon',
        'Reverse osmosis systems; Water softeners; Wastewater treatment chemicals; UV sterilizers; Sludge disposal',
    ),
}

# An extra category registration that makes the "registered but cannot
# supply" case visible: an office equipment dealer also registered under
# Audio and Visual Equipment, whose products match none of that group's items.
EXTRA_REGISTRATIONS = (
    ('Office Equipment Trading A (Demo)', 'Audio and Visual Equipment'),
)


def products_for(company_name, category_names):
    """The demo products for one supplier, one per line ('' if none listed).

    Trading A suppliers get the first list of their category, every other one
    the second. A supplier with several categories gets the list of the first
    category that has one, in the order given.
    """
    variant = 0 if company_name.rstrip().removesuffix('(Demo)').rstrip().endswith(' A') else 1
    for name in category_names:
        lists = DEMO_PRODUCTS.get(name)
        if lists:
            return '\n'.join(entry.strip() for entry in lists[variant].split(';') if entry.strip())
    return ''
