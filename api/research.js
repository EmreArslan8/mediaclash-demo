/*
 * MediaClash profil araştırma endpoint'i.
 * Sağlayıcı anahtarları yalnızca sunucuda okunur; tarayıcıya gönderilmez.
 */
module.exports = async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Yalnızca POST isteği kabul edilir." });
  }

  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const apiKey = process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY;
  if (!openRouterKey && !apiKey) {
    return res.status(500).json({ error: "OPENROUTER_API_KEY veya GEMINI_API_KEY tanımlı değil." });
  }

  const command = typeof req.body?.command === "string" ? req.body.command.trim() : "";
  if (command.length < 3 || command.length > 700) {
    return res.status(400).json({ error: "Komut 3–700 karakter arasında olmalıdır." });
  }

  const prompt = `Sen MediaClash için çalışan dikkatli bir medya veri araştırmacısısın.

Editör komutu: ${command}

Görev:
- Yalnızca kamuya açık ve yasal olarak erişilebilir web kaynaklarını kullan.
- Kişinin doğru kimliğini eşleştir; aynı isimli kişileri karıştırma.
- Güncel biyografi, meslek/kategori, sosyal medya erişimi, arama ilgisi, son 30 gün haber görünürlüğü ve doğrulanabilir başarıları araştır.
- Kesin kaynağı olmayan sayısal bilgileri ASLA uydurma; "doğrulanamadı" yaz.
- Kişisel adres, telefon, aile bireylerinin özel bilgileri veya hassas kişisel veri toplama.
- Kaynaklar arasında çelişki varsa açıkça belirt.
- Türkçe, kısa ve editörün inceleyebileceği bir taslak hazırla.

Yanıt biçimi:
1. PROFİL ÖZETİ
2. DOĞRULANAN VERİLER
3. CLASH İÇİN KULLANILABİLİR METRİKLER
4. ÇELİŞKİLER / EKSİKLER
5. EDİTÖR NOTU

Her önemli iddiayı web kaynağıyla destekle.`;

  try {
    if (openRouterKey) {
      const configuredModel = process.env.OPENROUTER_MODEL;
      // Genel ücretsiz yönlendirici bazen yalnızca moderasyon modeli seçebiliyor.
      const openRouterModel = !configuredModel || configuredModel === "openrouter/free"
        ? "openai/gpt-oss-20b:free"
        : configuredModel;
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${openRouterKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": process.env.SITE_URL || "https://github.com/EmreArslan8/mediaclash-demo",
          "X-Title": "MediaClash"
        },
        body: JSON.stringify({
          model: openRouterModel,
          messages: [{
            role: "system",
            content: "Canlı web erişimin yok. Güncel olduğunu doğrulayamadığın hiçbir bilgiyi kesin gerçek gibi sunma. Bilgi kesim tarihinden sonra değişebilecek istatistiklere 'güncel kaynak gerekli' yaz. Türkçe yanıt ver."
          }, { role: "user", content: prompt }],
          max_tokens: 1400,
          temperature: 0.2
        })
      });
      const data = await response.json();
      if (!response.ok) return res.status(response.status).json({ error: data?.error?.message || "OpenRouter isteği başarısız oldu." });
      const text = data?.choices?.[0]?.message?.content || "Yanıt metni alınamadı.";
      return res.status(200).json({
        text,
        citations: [],
        model: data.model,
        provider: "OpenRouter Free",
        warning: "Canlı web araması kapalıdır; yayın öncesi kaynak doğrulaması gerekir.",
        researchedAt: new Date().toISOString()
      });
    }

    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: process.env.GEMINI_MODEL || "gemini-3.5-flash",
        tools: [{ type: "google_search" }],
        input: prompt
      })
    });

    const data = await response.json();
    if (!response.ok) {
      const message = data?.error?.message || "Gemini isteği başarısız oldu.";
      return res.status(response.status).json({ error: message });
    }

    const contentBlocks = (data.steps || []).filter(step => step.type === "model_output").flatMap(step => step.content || []);
    const textBlocks = contentBlocks.filter(block => block.type === "text");
    const text = data.output_text || textBlocks.map(block => block.text || "").join("\n") || "Yanıt metni alınamadı.";
    const citations = textBlocks.flatMap(block => block.annotations || [])
      .filter(item => item.type === "url_citation" && item.url)
      .map(item => ({ title: item.title || new URL(item.url).hostname, url: item.url }))
      .filter((item, index, all) => all.findIndex(other => other.url === item.url) === index)
      .slice(0, 12);

    return res.status(200).json({ text, citations, model: data.model, provider: "Gemini Search", researchedAt: new Date().toISOString() });
  } catch (error) {
    console.error("Gemini profile research error:", error);
    return res.status(500).json({ error: "Araştırma servisine şu anda ulaşılamıyor." });
  }
};
