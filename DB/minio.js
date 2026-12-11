// const minio=require("minio")
// const minioClient=new minio.Client({
// endPoint:"100.117.158.50",
// port: 9000,
//   useSSL: false,
//   accessKey: "minioadmin",
//   secretKey: "minioadmin123"
// })
// module.exports = minioClient;

const minio = require("minio");

const minioClient = new minio.Client({
  endPoint: "thofuminio.stackenzo.com",
  port: 443,
  useSSL: true,
  accessKey: "minioadmin",
  secretKey: "minioadmin123"
});

console.log("MinIO client created");

minioClient.listBuckets((err, buckets) => {
  if (err) {
    console.error("❌ MINIO CONNECTION FAILED");
    console.error(err);
    return;
  }

  console.log("✅ MINIO CONNECTION SUCCESS");
  console.log("Buckets:", buckets);
});

module.exports = minioClient;
