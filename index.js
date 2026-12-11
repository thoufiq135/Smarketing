const express=require("express")
const app=express()
const cors=require("cors")
app.use(express.json())
app.use(cors())
const minioClient=require("./DB/minio")
const{connectDB,pool}=require("./DB/psql")
const {connect_usersDB,Userspool}=require("./DB/usersDB")
const campaign=require("./routes/management/campaigns")
const cities=require("./routes/management/cities")
const employees=require("./routes/management/employees")
const Mcities=require("./routes/management/Mcities")
const targetsRoutes = require("./routes/management/target");
const targetCategoriesRoutes = require("./routes/management/targetCatagories");
const targetContactsRoutes = require("./routes/management/targetcontacts");
const targetAssignmentsRoutes = require("./routes/management/targetassignments");
const employee=require("./routes/employee/employee")
const dashboard=require("./routes/management/dashboard")
const createCity=require("./routes/management/citiescreate")
const { XIcon } = require("lucide-react")
connectDB()
connect_usersDB()
minioClient.listBuckets((err, buckets) => {
    if (err) {
        console.error("MINIO CONNECTION FAILED");
        console.error(err);
        return;
    }

    console.log("MINIO CONNECTION SUCCESS");
    console.log("Buckets:", buckets);
});
app.get("/",(req,res)=>{
    res.send("<h1>server is working bhai</h1>")
})
app.use("/campagin",campaign)
app.use("/cities",cities)
app.use("/employees",employees)
app.use("/Mcities",Mcities)
app.use("/api/targets", targetsRoutes);
app.use("/api/target-categories", targetCategoriesRoutes);
app.use("/api/targets", targetContactsRoutes);
app.use("/api/target-assignments", targetAssignmentsRoutes);
app.use("/employees",employee)
app.use("/dashboard",dashboard)
app.use("/createCity",createCity)
app.listen("2200",()=>{
    console.log("app is running on port 2200")
})